package com.lectureboard.pure;

import android.os.Bundle;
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
            boardWebView.setLayerType(WebView.LAYER_TYPE_HARDWARE, null);
            startLanDiscovery();
        }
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
    protected void onDestroy() {
        discovering.set(false);
        super.onDestroy();
    }
}
