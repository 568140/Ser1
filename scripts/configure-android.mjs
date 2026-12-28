import fs from 'node:fs';
import path from 'node:path';

const androidRoot = path.resolve(process.cwd(), 'android');
const manifestPath = path.join(androidRoot, 'app/src/main/AndroidManifest.xml');
const stringsPath = path.join(androidRoot, 'app/src/main/res/values/strings.xml');
const stylesPath = path.join(androidRoot, 'app/src/main/res/values/styles.xml');
const mainActivityPath = path.join(
  androidRoot,
  'app/src/main/java/com/serapp/calculator/MainActivity.java',
);

if (!fs.existsSync(manifestPath)) {
  console.error('Android platform not found. Run "npx cap add android" first.');
  process.exit(1);
}

// 1. Patch AndroidManifest.xml with camera, mic, audio, and network permissions
let manifest = fs.readFileSync(manifestPath, 'utf8');

const permissionsToAdd = [
  '<uses-permission android:name="android.permission.INTERNET" />',
  '<uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />',
  '<uses-permission android:name="android.permission.CAMERA" />',
  '<uses-permission android:name="android.permission.RECORD_AUDIO" />',
  '<uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />',
  '<uses-feature android:name="android.hardware.camera" android:required="false" />',
  '<uses-feature android:name="android.hardware.camera.autofocus" android:required="false" />',
  '<uses-feature android:name="android.hardware.microphone" android:required="false" />',
];

for (const perm of permissionsToAdd) {
  const nameMatch = perm.match(/android:name="([^"]+)"/);
  if (nameMatch && !manifest.includes(`android:name="${nameMatch[1]}"`)) {
    manifest = manifest.replace(
      '</manifest>',
      `    ${perm}\n</manifest>`,
    );
  }
}

if (!manifest.includes('android:usesCleartextTraffic')) {
  manifest = manifest.replace(
    '<application',
    '<application\n        android:usesCleartextTraffic="false"',
  );
}

// Keep screen portrait-friendly & smooth keyboard resize inside chat
if (!manifest.includes('android:windowSoftInputMode')) {
  manifest = manifest.replace(
    'android:configChanges=',
    'android:windowSoftInputMode="adjustResize"\n            android:configChanges=',
  );
}

fs.writeFileSync(manifestPath, manifest, 'utf8');
console.log('Patched AndroidManifest.xml');

// 2. Ensure Arabic app name in strings.xml
if (fs.existsSync(stringsPath)) {
  let strings = fs.readFileSync(stringsPath, 'utf8');
  strings = strings.replace(
    /<string name="app_name">[^<]*<\/string>/,
    '<string name="app_name">آلة حاسبة</string>',
  );
  strings = strings.replace(
    /<string name="title_activity_main">[^<]*<\/string>/,
    '<string name="title_activity_main">آلة حاسبة</string>',
  );
  fs.writeFileSync(stringsPath, strings, 'utf8');
  console.log('Patched strings.xml');
}

// 3. Dark background & status bar styling in styles.xml
if (fs.existsSync(stylesPath)) {
  let styles = fs.readFileSync(stylesPath, 'utf8');
  if (!styles.includes('android:statusBarColor')) {
    styles = styles.replace(
      /(<style\s+name="AppTheme\.NoActionBar"[^>]*>)/,
      `$1\n        <item name="android:windowBackground">#0F1114</item>\n        <item name="android:statusBarColor">#0F1114</item>\n        <item name="android:navigationBarColor">#0F1114</item>`,
    );
    fs.writeFileSync(stylesPath, styles, 'utf8');
    console.log('Patched styles.xml');
  }
}

// 4. Write MainActivity.java with runtime WebRTC (camera/mic) permission bridge
if (fs.existsSync(path.dirname(mainActivityPath))) {
  const mainActivitySource = `package com.serapp.calculator;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.webkit.PermissionRequest;
import android.webkit.WebView;
import androidx.annotation.NonNull;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends BridgeActivity {
    private static final int MEDIA_PERMISSION_REQUEST_CODE = 1001;
    private PermissionRequest pendingWebPermissionRequest = null;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        WebView webView = getBridge().getWebView();
        if (webView != null) {
            webView.getSettings().setMediaPlaybackRequiresUserGesture(false);
            webView.setWebChromeClient(new BridgeWebChromeClient(getBridge()) {
                @Override
                public void onPermissionRequest(final PermissionRequest request) {
                    runOnUiThread(() -> {
                        List<String> neededAndroidPerms = new ArrayList<>();
                        for (String resource : request.getResources()) {
                            if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource)) {
                                if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.RECORD_AUDIO)
                                        != PackageManager.PERMISSION_GRANTED) {
                                    neededAndroidPerms.add(Manifest.permission.RECORD_AUDIO);
                                }
                            } else if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource)) {
                                if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.CAMERA)
                                        != PackageManager.PERMISSION_GRANTED) {
                                    neededAndroidPerms.add(Manifest.permission.CAMERA);
                                }
                            }
                        }

                        if (neededAndroidPerms.isEmpty()) {
                            request.grant(request.getResources());
                        } else {
                            pendingWebPermissionRequest = request;
                            ActivityCompat.requestPermissions(
                                MainActivity.this,
                                neededAndroidPerms.toArray(new String[0]),
                                MEDIA_PERMISSION_REQUEST_CODE
                            );
                        }
                    });
                }
            });
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, @NonNull String[] permissions, @NonNull int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == MEDIA_PERMISSION_REQUEST_CODE && pendingWebPermissionRequest != null) {
            boolean allGranted = grantResults.length > 0;
            for (int result : grantResults) {
                if (result != PackageManager.PERMISSION_GRANTED) {
                    allGranted = false;
                    break;
                }
            }
            if (allGranted) {
                pendingWebPermissionRequest.grant(pendingWebPermissionRequest.getResources());
            } else {
                pendingWebPermissionRequest.deny();
            }
            pendingWebPermissionRequest = null;
        }
    }
}
`;
  fs.writeFileSync(mainActivityPath, mainActivitySource, 'utf8');
  console.log('Configured MainActivity.java for WebRTC permissions');
}
