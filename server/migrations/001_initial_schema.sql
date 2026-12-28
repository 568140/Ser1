-- ============================================================================
-- Migration 001: Initial Empty Schema for CalcNote VPS Backend (PostgreSQL)
--
-- Design goals:
--   - Matches all live app entities without changing E2EE, PIN, or phoneHash.
--   - Zero seed/demo users; database begins completely empty.
--   - Foreign keys, CHECK constraints, unique constraints for idempotency,
--     and cursor/timestamp indexes for offline outbox & reconnect sync.
--   - Server NEVER stores plaintext 1:1 messages, raw PINs, or private keys.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. Phone Accounts & Device Sessions
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS phones (
  phone_hash          CHAR(64) PRIMARY KEY
                        CHECK (phone_hash ~ '^[a-f0-9]{64}$'),
  display_name        VARCHAR(64) NOT NULL
                        CHECK (char_length(display_name) >= 1),
  public_key_spki     TEXT NOT NULL
                        CHECK (char_length(public_key_spki) BETWEEN 40 AND 1024),
  key_fingerprint     VARCHAR(64) NOT NULL
                        CHECK (char_length(key_fingerprint) BETWEEN 8 AND 64),
  pin_hash            VARCHAR(128) NOT NULL
                        CHECK (char_length(pin_hash) >= 20),
  pin_salt            VARCHAR(64) NOT NULL
                        CHECK (char_length(pin_salt) >= 12),
  pin_iterations      INTEGER NOT NULL
                        CHECK (pin_iterations BETWEEN 100000 AND 500000),
  wrapped_private_key TEXT NOT NULL
                        CHECK (char_length(wrapped_private_key) BETWEEN 20 AND 4096),
  wrap_iv             VARCHAR(64) NOT NULL
                        CHECK (char_length(wrap_iv) >= 12),
  wrap_salt           VARCHAR(64) NOT NULL
                        CHECK (char_length(wrap_salt) >= 12),
  trigger_mode        VARCHAR(16) NOT NULL DEFAULT 'equals'
                        CHECK (trigger_mode IN ('equals', 'double_equals')),
  auto_lock_minutes   INTEGER NOT NULL DEFAULT 5
                        CHECK (auto_lock_minutes BETWEEN 0 AND 1440),
  bio                 VARCHAR(180) NOT NULL DEFAULT '',
  avatar_media_id     UUID,
  avatar_data_url     TEXT
                        CHECK (avatar_data_url IS NULL OR char_length(avatar_data_url) <= 180000),
  is_online           BOOLEAN NOT NULL DEFAULT FALSE,
  last_active_at      TIMESTAMPTZ,
  privacy_settings    JSONB NOT NULL DEFAULT '{"lastSeen":"everyone","avatar":"everyone","bio":"everyone"}'::jsonb,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS phone_sessions (
  phone_hash    CHAR(64) NOT NULL REFERENCES phones(phone_hash) ON DELETE CASCADE,
  session_id    VARCHAR(128) NOT NULL CHECK (session_id ~ '^[a-zA-Z0-9_-]{8,128}$'),
  device_label  VARCHAR(100) NOT NULL CHECK (char_length(device_label) >= 1),
  revoked       BOOLEAN NOT NULL DEFAULT FALSE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (phone_hash, session_id)
);

CREATE INDEX IF NOT EXISTS idx_phone_sessions_active
  ON phone_sessions (phone_hash, revoked, last_seen_at DESC);

-- Cross-device seen status sync map (max 300 entries enforced at app layer)
CREATE TABLE IF NOT EXISTS phone_status_meta (
  phone_hash  CHAR(64) PRIMARY KEY REFERENCES phones(phone_hash) ON DELETE CASCADE,
  viewed_map  JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- End-to-end encrypted cross-device backup of saved contacts & tombstones
CREATE TABLE IF NOT EXISTS phone_contacts_meta (
  phone_hash  CHAR(64) PRIMARY KEY REFERENCES phones(phone_hash) ON DELETE CASCADE,
  ciphertext  TEXT NOT NULL CHECK (char_length(ciphertext) BETWEEN 1 AND 750000),
  iv          VARCHAR(64) NOT NULL CHECK (char_length(iv) >= 12),
  version     INTEGER NOT NULL DEFAULT 1 CHECK (version = 1),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- 2. Private Media Metadata (Files stored outside public web root)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS media_objects (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_hash    CHAR(64) NOT NULL REFERENCES phones(phone_hash) ON DELETE CASCADE,
  scope         VARCHAR(24) NOT NULL
                  CHECK (scope IN ('avatar', 'conversation', 'group', 'status', 'channel')),
  scope_id      VARCHAR(160) NOT NULL
                  CHECK (scope_id ~ '^[a-zA-Z0-9_-]{1,160}$'),
  storage_key   TEXT NOT NULL UNIQUE,
  mime_type     VARCHAR(128) NOT NULL,
  size_bytes    BIGINT NOT NULL CHECK (size_bytes >= 0),
  sha256_hex    CHAR(64) CHECK (sha256_hex IS NULL OR sha256_hex ~ '^[a-f0-9]{64}$'),
  is_encrypted  BOOLEAN NOT NULL DEFAULT TRUE,
  iv            VARCHAR(64),
  original_name VARCHAR(255),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at    TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_media_scope
  ON media_objects (scope, scope_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_media_owner
  ON media_objects (owner_hash, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_media_expires
  ON media_objects (expires_at)
  WHERE expires_at IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_phones_avatar_media'
  ) THEN
    ALTER TABLE phones
      ADD CONSTRAINT fk_phones_avatar_media
      FOREIGN KEY (avatar_media_id) REFERENCES media_objects(id) ON DELETE SET NULL;
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 3. Encrypted 1:1 & Self-Notes Conversations + Messages
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS conversations (
  id                  VARCHAR(160) PRIMARY KEY CHECK (id ~ '^[a-zA-Z0-9_-]{1,160}$'),
  is_self             BOOLEAN NOT NULL DEFAULT FALSE,
  a_phone_hash        CHAR(64) NOT NULL REFERENCES phones(phone_hash) ON DELETE CASCADE,
  a_name              VARCHAR(64) NOT NULL,
  a_public_key        TEXT NOT NULL,
  a_fingerprint       VARCHAR(64) NOT NULL,
  b_phone_hash        CHAR(64) NOT NULL REFERENCES phones(phone_hash) ON DELETE CASCADE,
  b_name              VARCHAR(64) NOT NULL,
  b_public_key        TEXT NOT NULL,
  b_fingerprint       VARCHAR(64) NOT NULL,
  last_sender_hash    CHAR(64) NOT NULL,
  last_message_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  a_last_delivered_at TIMESTAMPTZ,
  b_last_delivered_at TIMESTAMPTZ,
  a_last_read_at      TIMESTAMPTZ,
  b_last_read_at      TIMESTAMPTZ,
  a_typing_at         TIMESTAMPTZ,
  b_typing_at         TIMESTAMPTZ,
  a_recording_at      TIMESTAMPTZ,
  b_recording_at      TIMESTAMPTZ,
  pinned_message_ids  JSONB NOT NULL DEFAULT '[]'::jsonb,
  blocked_by          JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_conversations_updated
  ON conversations (updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_conversations_last_msg
  ON conversations (last_message_at DESC);

CREATE TABLE IF NOT EXISTS conversation_members (
  conv_id     VARCHAR(160) NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  phone_hash  CHAR(64) NOT NULL REFERENCES phones(phone_hash) ON DELETE CASCADE,
  slot        CHAR(1) NOT NULL CHECK (slot IN ('a', 'b')),
  joined_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (conv_id, phone_hash)
);

CREATE INDEX IF NOT EXISTS idx_conversation_members_phone
  ON conversation_members (phone_hash, conv_id);

-- End-to-end encrypted messages (client-generated ID provides idempotency)
CREATE TABLE IF NOT EXISTS messages (
  id                    VARCHAR(128) NOT NULL CHECK (id ~ '^[a-zA-Z0-9_-]{1,128}$'),
  conv_id               VARCHAR(160) NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_hash           CHAR(64) NOT NULL REFERENCES phones(phone_hash) ON DELETE CASCADE,
  ciphertext            TEXT NOT NULL CHECK (char_length(ciphertext) BETWEEN 1 AND 750000),
  iv                    VARCHAR(64) NOT NULL CHECK (char_length(iv) BETWEEN 12 AND 64),
  msg_type              VARCHAR(16) NOT NULL
                          CHECK (msg_type IN ('text','image','audio','video','file','album','contact','location','sticker')),
  media_id              UUID REFERENCES media_objects(id) ON DELETE SET NULL,
  reactions             JSONB NOT NULL DEFAULT '{}'::jsonb,
  edited_at             TIMESTAMPTZ,
  deleted_for_everyone  BOOLEAN NOT NULL DEFAULT FALSE,
  deleted_for           JSONB NOT NULL DEFAULT '[]'::jsonb,
  listened_by           JSONB NOT NULL DEFAULT '[]'::jsonb,
  seq                   BIGSERIAL NOT NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (conv_id, id)
);

CREATE INDEX IF NOT EXISTS idx_messages_conv_created
  ON messages (conv_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_messages_conv_updated
  ON messages (conv_id, updated_at ASC, seq ASC);

CREATE INDEX IF NOT EXISTS idx_messages_conv_seq
  ON messages (conv_id, seq ASC);

-- ----------------------------------------------------------------------------
-- 4. E2EE WebRTC Calls & ICE Candidates
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS calls (
  id                VARCHAR(128) NOT NULL CHECK (id ~ '^[a-zA-Z0-9_-]{1,128}$'),
  conv_id           VARCHAR(160) NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  caller_hash       CHAR(64) NOT NULL REFERENCES phones(phone_hash) ON DELETE CASCADE,
  callee_hash       CHAR(64) NOT NULL REFERENCES phones(phone_hash) ON DELETE CASCADE,
  call_type         VARCHAR(10) NOT NULL CHECK (call_type IN ('audio', 'video')),
  status            VARCHAR(16) NOT NULL
                      CHECK (status IN ('ringing', 'accepted', 'rejected', 'ended', 'missed')),
  offer_ciphertext  TEXT NOT NULL CHECK (char_length(offer_ciphertext) <= 64000),
  offer_iv          VARCHAR(64) NOT NULL CHECK (char_length(offer_iv) <= 64),
  answer_ciphertext TEXT CHECK (answer_ciphertext IS NULL OR char_length(answer_ciphertext) <= 64000),
  answer_iv         VARCHAR(64) CHECK (answer_iv IS NULL OR char_length(answer_iv) <= 64),
  ended_by_hash     CHAR(64),
  duration_sec      INTEGER CHECK (duration_sec IS NULL OR duration_sec BETWEEN 0 AND 86400),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (conv_id, id)
);

CREATE INDEX IF NOT EXISTS idx_calls_conv_created
  ON calls (conv_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_calls_callee_status
  ON calls (callee_hash, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS call_candidates (
  id          VARCHAR(128) NOT NULL CHECK (id ~ '^[a-zA-Z0-9_-]{1,128}$'),
  conv_id     VARCHAR(160) NOT NULL,
  call_id     VARCHAR(128) NOT NULL,
  sender_hash CHAR(64) NOT NULL REFERENCES phones(phone_hash) ON DELETE CASCADE,
  role        VARCHAR(10) NOT NULL CHECK (role IN ('caller', 'callee')),
  ciphertext  TEXT NOT NULL CHECK (char_length(ciphertext) <= 8000),
  iv          VARCHAR(64) NOT NULL CHECK (char_length(iv) <= 64),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (conv_id, call_id, id),
  FOREIGN KEY (conv_id, call_id) REFERENCES calls(conv_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_call_candidates_call_created
  ON call_candidates (conv_id, call_id, created_at ASC);

-- ----------------------------------------------------------------------------
-- 5. Groups, Members, Messages, Join Requests & Append-Only Audit Log
--    (Matches current app: group messages are structured non-E2EE records)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS groups (
  id                      VARCHAR(128) PRIMARY KEY CHECK (id ~ '^[a-zA-Z0-9_-]{1,128}$'),
  name                    VARCHAR(64) NOT NULL CHECK (char_length(name) >= 1),
  description             VARCHAR(200) NOT NULL DEFAULT '',
  avatar_media_id         UUID REFERENCES media_objects(id) ON DELETE SET NULL,
  avatar_data_url         TEXT CHECK (avatar_data_url IS NULL OR char_length(avatar_data_url) <= 180000),
  only_admins_send        BOOLEAN NOT NULL DEFAULT FALSE,
  only_admins_edit_info   BOOLEAN NOT NULL DEFAULT FALSE,
  only_admins_add_members BOOLEAN NOT NULL DEFAULT FALSE,
  require_join_approval   BOOLEAN NOT NULL DEFAULT FALSE,
  only_admins_pin         BOOLEAN NOT NULL DEFAULT FALSE,
  pinned_message_ids      JSONB NOT NULL DEFAULT '[]'::jsonb,
  invite_code             VARCHAR(32) UNIQUE
                            CHECK (invite_code IS NULL OR invite_code ~ '^[a-zA-Z0-9_-]{8,32}$'),
  invite_enabled          BOOLEAN NOT NULL DEFAULT FALSE,
  last_sender_hash        CHAR(64) NOT NULL,
  last_sender_name        VARCHAR(64),
  last_preview            VARCHAR(140),
  last_message_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  typing_map              JSONB NOT NULL DEFAULT '{}'::jsonb,
  recording_map           JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by_hash         CHAR(64) NOT NULL REFERENCES phones(phone_hash) ON DELETE RESTRICT,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_groups_last_msg
  ON groups (last_message_at DESC);

CREATE TABLE IF NOT EXISTS group_members (
  group_id      VARCHAR(128) NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  phone_hash    CHAR(64) NOT NULL REFERENCES phones(phone_hash) ON DELETE CASCADE,
  display_name  VARCHAR(64) NOT NULL,
  is_admin      BOOLEAN NOT NULL DEFAULT FALSE,
  last_read_at  TIMESTAMPTZ,
  joined_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (group_id, phone_hash)
);

CREATE INDEX IF NOT EXISTS idx_group_members_phone
  ON group_members (phone_hash, group_id);

CREATE TABLE IF NOT EXISTS group_messages (
  id                    VARCHAR(128) NOT NULL CHECK (id ~ '^[a-zA-Z0-9_-]{1,128}$'),
  group_id              VARCHAR(128) NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  sender_hash           CHAR(64) NOT NULL REFERENCES phones(phone_hash) ON DELETE CASCADE,
  sender_name           VARCHAR(64) NOT NULL,
  msg_type              VARCHAR(16) NOT NULL
                          CHECK (msg_type IN ('text','image','album','audio','video','file','location','contact','sticker','system')),
  text                  TEXT NOT NULL CHECK (char_length(text) <= 2000),
  media_id              UUID REFERENCES media_objects(id) ON DELETE SET NULL,
  media_data            TEXT CHECK (media_data IS NULL OR char_length(media_data) <= 680000),
  media_meta            JSONB,
  mentions              JSONB NOT NULL DEFAULT '[]'::jsonb,
  forwarded             BOOLEAN NOT NULL DEFAULT FALSE,
  reply_to              JSONB,
  reactions             JSONB NOT NULL DEFAULT '{}'::jsonb,
  edited_at             TIMESTAMPTZ,
  deleted_for_everyone  BOOLEAN NOT NULL DEFAULT FALSE,
  deleted_for           JSONB NOT NULL DEFAULT '[]'::jsonb,
  seq                   BIGSERIAL NOT NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (group_id, id)
);

CREATE INDEX IF NOT EXISTS idx_group_messages_created
  ON group_messages (group_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_group_messages_updated
  ON group_messages (group_id, updated_at ASC, seq ASC);

CREATE TABLE IF NOT EXISTS group_join_requests (
  id                VARCHAR(128) NOT NULL CHECK (id ~ '^[a-zA-Z0-9_-]{1,128}$'),
  group_id          VARCHAR(128) NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  requester_hash    CHAR(64) NOT NULL REFERENCES phones(phone_hash) ON DELETE CASCADE,
  requester_name    VARCHAR(64) NOT NULL,
  invite_code       VARCHAR(32),
  status            VARCHAR(16) NOT NULL DEFAULT 'pending'
                      CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewed_by_hash  CHAR(64),
  reviewed_by_name  VARCHAR(64),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_at       TIMESTAMPTZ,
  PRIMARY KEY (group_id, id)
);

CREATE INDEX IF NOT EXISTS idx_group_join_requests_status
  ON group_join_requests (group_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS group_audit_log (
  id           VARCHAR(128) NOT NULL CHECK (id ~ '^[a-zA-Z0-9_-]{1,128}$'),
  group_id     VARCHAR(128) NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  action       VARCHAR(48) NOT NULL,
  actor_hash   CHAR(64) NOT NULL,
  actor_name   VARCHAR(64) NOT NULL,
  target_hash  CHAR(64),
  target_name  VARCHAR(64),
  summary      VARCHAR(240) NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (group_id, id)
);

CREATE INDEX IF NOT EXISTS idx_group_audit_log_created
  ON group_audit_log (group_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- 6. 24-Hour Status Updates, Views & Reactions
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS statuses (
  id                 VARCHAR(128) PRIMARY KEY CHECK (id ~ '^[a-zA-Z0-9_-]{1,128}$'),
  author_hash        CHAR(64) NOT NULL REFERENCES phones(phone_hash) ON DELETE CASCADE,
  author_name        VARCHAR(64) NOT NULL,
  author_avatar      TEXT CHECK (author_avatar IS NULL OR char_length(author_avatar) <= 180000),
  kind               VARCHAR(16) NOT NULL CHECK (kind IN ('text', 'image', 'video')),
  text               VARCHAR(400),
  bg_color           VARCHAR(24),
  media_id           UUID REFERENCES media_objects(id) ON DELETE SET NULL,
  image_data_url     TEXT CHECK (image_data_url IS NULL OR char_length(image_data_url) <= 420000),
  video_data_url     TEXT CHECK (video_data_url IS NULL OR char_length(video_data_url) <= 620000),
  video_mime         VARCHAR(48),
  video_duration_sec INTEGER CHECK (video_duration_sec IS NULL OR video_duration_sec BETWEEN 0 AND 60),
  caption            VARCHAR(200),
  privacy_mode       VARCHAR(16) NOT NULL DEFAULT 'contacts'
                       CHECK (privacy_mode IN ('contacts', 'except', 'only')),
  allowed_hashes     JSONB NOT NULL DEFAULT '[]'::jsonb,
  excluded_hashes    JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at         TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '24 hours')
);

CREATE INDEX IF NOT EXISTS idx_statuses_expires
  ON statuses (expires_at ASC);

CREATE INDEX IF NOT EXISTS idx_statuses_author_created
  ON statuses (author_hash, created_at DESC);

CREATE TABLE IF NOT EXISTS status_views (
  status_id      VARCHAR(128) NOT NULL REFERENCES statuses(id) ON DELETE CASCADE,
  viewer_hash    CHAR(64) NOT NULL REFERENCES phones(phone_hash) ON DELETE CASCADE,
  viewer_name    VARCHAR(64) NOT NULL,
  viewer_avatar  TEXT CHECK (viewer_avatar IS NULL OR char_length(viewer_avatar) <= 180000),
  viewed_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (status_id, viewer_hash)
);

CREATE TABLE IF NOT EXISTS status_reactions (
  status_id    VARCHAR(128) NOT NULL REFERENCES statuses(id) ON DELETE CASCADE,
  reactor_hash CHAR(64) NOT NULL REFERENCES phones(phone_hash) ON DELETE CASCADE,
  emoji        VARCHAR(16) NOT NULL CHECK (char_length(emoji) BETWEEN 1 AND 16),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (status_id, reactor_hash)
);

-- ----------------------------------------------------------------------------
-- 7. Broadcast Channels, Followers & Posts
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS channels (
  id                VARCHAR(128) PRIMARY KEY CHECK (id ~ '^[a-zA-Z0-9_-]{1,128}$'),
  name              VARCHAR(64) NOT NULL CHECK (char_length(name) >= 1),
  description       VARCHAR(240) NOT NULL DEFAULT '',
  avatar_media_id   UUID REFERENCES media_objects(id) ON DELETE SET NULL,
  avatar_data_url   TEXT CHECK (avatar_data_url IS NULL OR char_length(avatar_data_url) <= 180000),
  owner_hash        CHAR(64) NOT NULL REFERENCES phones(phone_hash) ON DELETE CASCADE,
  owner_name        VARCHAR(64) NOT NULL,
  follower_count    INTEGER NOT NULL DEFAULT 1 CHECK (follower_count >= 0),
  last_post_preview VARCHAR(140),
  last_post_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_channels_last_post
  ON channels (last_post_at DESC);

CREATE INDEX IF NOT EXISTS idx_channels_owner
  ON channels (owner_hash);

CREATE TABLE IF NOT EXISTS channel_followers (
  channel_id   VARCHAR(128) NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  phone_hash   CHAR(64) NOT NULL REFERENCES phones(phone_hash) ON DELETE CASCADE,
  followed_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (channel_id, phone_hash)
);

CREATE INDEX IF NOT EXISTS idx_channel_followers_phone
  ON channel_followers (phone_hash, channel_id);

CREATE TABLE IF NOT EXISTS channel_posts (
  id              VARCHAR(128) NOT NULL CHECK (id ~ '^[a-zA-Z0-9_-]{1,128}$'),
  channel_id      VARCHAR(128) NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  author_hash     CHAR(64) NOT NULL REFERENCES phones(phone_hash) ON DELETE CASCADE,
  author_name     VARCHAR(64) NOT NULL,
  kind            VARCHAR(16) NOT NULL CHECK (kind IN ('text', 'image')),
  text            TEXT NOT NULL CHECK (char_length(text) <= 2000),
  media_id        UUID REFERENCES media_objects(id) ON DELETE SET NULL,
  image_data_url  TEXT CHECK (image_data_url IS NULL OR char_length(image_data_url) <= 420000),
  reactions       JSONB NOT NULL DEFAULT '{}'::jsonb,
  seq             BIGSERIAL NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (channel_id, id)
);

CREATE INDEX IF NOT EXISTS idx_channel_posts_created
  ON channel_posts (channel_id, created_at DESC, seq DESC);

-- ----------------------------------------------------------------------------
-- 8. Server-Only Auth Challenges, Push Devices, Dedup & Rate Limits
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS push_challenges (
  challenge_id              VARCHAR(64) PRIMARY KEY CHECK (challenge_id ~ '^ch_[a-f0-9]{48}$'),
  account_id                CHAR(64) NOT NULL REFERENCES phones(phone_hash) ON DELETE CASCADE,
  device_id                 VARCHAR(128) NOT NULL CHECK (device_id ~ '^[a-zA-Z0-9_-]{8,128}$'),
  nonce                     VARCHAR(64) NOT NULL,
  server_private_key_pkcs8  TEXT NOT NULL,
  used                      BOOLEAN NOT NULL DEFAULT FALSE,
  consumed_at               TIMESTAMPTZ,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at                TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_push_challenges_expires
  ON push_challenges (expires_at ASC);

CREATE TABLE IF NOT EXISTS push_devices (
  account_id    CHAR(64) NOT NULL REFERENCES phones(phone_hash) ON DELETE CASCADE,
  device_id     VARCHAR(128) NOT NULL CHECK (device_id ~ '^[a-zA-Z0-9_-]{8,128}$'),
  platform      VARCHAR(16) NOT NULL CHECK (platform IN ('web', 'android-fcm', 'ios-apns')),
  token         TEXT NOT NULL CHECK (char_length(token) BETWEEN 32 AND 4096),
  token_hash    CHAR(64) NOT NULL,
  device_label  VARCHAR(100) NOT NULL DEFAULT 'Unknown Device',
  app_version   VARCHAR(32),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (account_id, device_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_push_devices_token_hash
  ON push_devices (token_hash);

CREATE INDEX IF NOT EXISTS idx_push_devices_account
  ON push_devices (account_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS push_events (
  event_hash  CHAR(64) PRIMARY KEY,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at  TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_push_events_expires
  ON push_events (expires_at ASC);

CREATE TABLE IF NOT EXISTS push_rate_limits (
  bucket_hash  CHAR(64) PRIMARY KEY,
  count        INTEGER NOT NULL CHECK (count >= 0),
  reset_at     TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_push_rate_limits_reset
  ON push_rate_limits (reset_at ASC);
