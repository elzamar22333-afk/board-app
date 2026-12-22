package com.lectureboard.pure;

import android.os.Bundle;
import android.webkit.WebSettings;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        WebView webView = getBridge().getWebView();
        if (webView != null) {
            WebSettings s = webView.getSettings();
            s.setJavaScriptEnabled(true);
            s.setDomStorageEnabled(true);
            webView.setLayerType(WebView.LAYER_TYPE_HARDWARE, null);

            // The bundled Android page is hosted on localhost. Its normal
            // auto-connect would therefore target the phone, not the PC.
            // Open the board's existing connection prompt once on launch.
            webView.postDelayed(() -> webView.evaluateJavascript(
                "(function(){var badge=document.getElementById('conn-badge');" +
                "if(badge && !document.body.classList.contains('role-view')) badge.click();})()",
                null
            ), 1500);
        }
    }
}
