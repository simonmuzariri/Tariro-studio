package com.omorfotechlabs.tariro.studio;

import android.os.Bundle;
import android.webkit.WebView;

import androidx.activity.OnBackPressedCallback;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // The app's own plugin: boards on a USB-OTG cable or classic Bluetooth (HC-05).
        registerPlugin(TariroSerialPlugin.class);
        // Plain HTTP from the native side: the phone-camera link to a computer on the local network.
        registerPlugin(TariroNetPlugin.class);
        super.onCreate(savedInstanceState);

        // Back: the page closes the window on top or goes back to the previous screen
        // (window.__tariroBack, in platform/back.ts). Only when it has nothing to go back to does
        // Back do what it normally does and leave the app.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView web = bridge != null ? bridge.getWebView() : null;
                if (web == null) {
                    leave();
                    return;
                }
                web.evaluateJavascript("!!(window.__tariroBack && window.__tariroBack())", (answer) -> {
                    if (!"true".equals(answer)) leave();
                });
            }

            private void leave() {
                setEnabled(false);
                getOnBackPressedDispatcher().onBackPressed();
                setEnabled(true);
            }
        });
    }
}
