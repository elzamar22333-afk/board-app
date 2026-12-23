package com.lectureboard.pure;

import android.os.Bundle;
import android.content.Intent;
import android.net.Uri;
import android.webkit.JavascriptInterface;
import com.google.zxing.integration.android.IntentIntegrator;
import com.google.zxing.integration.android.IntentResult;
import android.os.Handler;
import android.os.Looper;
import android.webkit.WebSettings;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicBoolean;

public class MainActivity extends BridgeActivity {
    private final AtomicBoolean discovering = new AtomicBoolean(false);
    private final Handler handler = new Handler(Looper.getMainLooper());
    private WebView boardWebView;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        boardWebView = getBridge().getWebView();
        if (boardWebView != null) {
            WebSettings s = boardWebView.getSettings();
            s.setJavaScriptEnabled(true);
            s.setDomStorageEnabled(true);
            // The Capacitor page runs on an HTTPS origin; pairing uses a local
            // ws:// address on the LAN. Allow that trusted local mixed content.
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.LOLLIPOP) {
                s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
            }
            boardWebView.setLayerType(WebView.LAYER_TYPE_HARDWARE, null);
            boardWebView.addJavascriptInterface(new NativeBridge(), "PLBNative");
            startLanDiscovery();
        }
    }


    private final class NativeBridge {
        @JavascriptInterface
        public void scanQr() {
            runOnUiThread(() -> new IntentIntegrator(MainActivity.this)
                    .setDesiredBarcodeFormats(IntentIntegrator.QR_CODE)
                    .setPrompt("وجّه الكاميرا إلى رمز QR الظاهر على الكمبيوتر")
                    .setBeepEnabled(false)
                    .setOrientationLocked(false)
                    .initiateScan());
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        IntentResult result = IntentIntegrator.parseActivityResult(requestCode, resultCode, data);
        if (result != null) {
            if (result.getContents() != null) {
                try {
                    Uri uri = Uri.parse(result.getContents());
                    String host = uri.getHost();
                    int port = uri.getPort() > 0 ? uri.getPort() : 3000;
                    String token = uri.getQueryParameter("token");
                    if (host != null && token != null && token.matches("[a-fA-F0-9]{36}")) {
                        String js = "window.__PLB_PAIR_QR && window.__PLB_PAIR_QR('" + host + ":" + port + "','" + token + "')";
                        if (boardWebView != null) boardWebView.post(() -> boardWebView.evaluateJavascript(js, null));
                    }
                } catch (Exception ignored) { }
            }
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    private void startLanDiscovery() {
        if (!discovering.compareAndSet(false, true)) return;
        new Thread(() -> {
            while (discovering.get() && !isFinishing()) {
                try (DatagramSocket socket = new DatagramSocket()) {
                    socket.setBroadcast(true);
                    socket.setSoTimeout(1800);
                    byte[] query = "PLB_DISCOVER_V1".getBytes(StandardCharsets.UTF_8);
                    socket.send(new DatagramPacket(query, query.length,
                            InetAddress.getByName("255.255.255.255"), 3001));
                    byte[] buffer = new byte[256];
                    DatagramPacket response = new DatagramPacket(buffer, buffer.length);
                    socket.receive(response);
                    String answer = new String(response.getData(), response.getOffset(),
                            response.getLength(), StandardCharsets.UTF_8).trim();
                    if (answer.startsWith("PLB_SERVER:")) {
                        String host = answer.substring("PLB_SERVER:".length());
                        handler.post(() -> {
                            if (boardWebView != null && !isFinishing()) {
                                String js = "window.__PLB_DISCOVERED_HOST && window.__PLB_DISCOVERED_HOST('" + host + "')";
                                boardWebView.evaluateJavascript(js, null);
                            }
                        });
                        Thread.sleep(5000);
                    }
                } catch (Exception ignored) {
                    try { Thread.sleep(1200); } catch (InterruptedException stop) { break; }
                }
            }
        }, "PLB-LAN-Discovery").start();
    }

    @Override
    public void onDestroy() {
        discovering.set(false);
        super.onDestroy();
    }
}
