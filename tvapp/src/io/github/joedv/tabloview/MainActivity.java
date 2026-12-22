package io.github.joedv.tabloview;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.content.DialogInterface;
import android.media.AudioDeviceInfo;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.MediaCodecInfo;
import android.media.MediaCodecList;
import android.media.MediaPlayer;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.VideoView;

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.URL;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * TabloView on a TV: the TV view of TabloView running on the PC (http://<PC>:7070/tv), full screen.
 * The remote's arrows and OK reach the page as key presses (no pointer); Back goes back through
 * the page and leaves the app from its first screen; Menu changes the PC's address. The PC's
 * address is found on the home network the first time, or typed. When TabloView can't be reached
 * (the PC asleep, the phone or TV off the home network), the app keeps checking and opens it again
 * by itself once it answers, or once the same computer turns up at a new address; Back on any of
 * these questions goes back a step or leaves the app.
 *
 * Every check goes through the network the PC is on (the one whose subnet holds its address), and
 * the page is opened through it too: with a phone tethered to the box, or a VPN, Android's main
 * network is that one, and the home network's addresses weren't reached (a black screen while the
 * page loaded for minutes, then "wasn't found").
 */
public class MainActivity extends Activity {
    static final int PORT = 7070;
    private WebView web;
    private SharedPreferences prefs;
    private AlertDialog dialog;
    /** TabloView couldn't be reached: the "Can't reach TabloView" question is up (or one opened from it) */
    private boolean lost;
    private AlertDialog lostDialog;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable watch = this::checkLost;
    private ConnectivityManager cm;
    /** Showing "Connecting to TabloView…" while the address is checked: Back leaves */
    private boolean connecting;
    /** Which open() is current: an older one's answer is ignored */
    private int attempt;
    /** Checks since TabloView was lost: every few, look for the same computer at another address */
    private int lostChecks;
    /** "Play on this box": Android's own player, behind the page (see the Bridge's playDirect) */
    private FrameLayout root, videoBox;
    private VideoView video;
    /** Which playDirect is current: an older player's news is ignored */
    private int directGen;
    private boolean directOn;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        prefs = getSharedPreferences("tabloview", MODE_PRIVATE);
        cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        web = new WebView(this);
        web.setBackgroundColor(Color.BLACK);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setUserAgentString(s.getUserAgentString() + " TabloViewTV/" + BuildConfig.VERSION);
        CookieManager.getInstance().setAcceptCookie(true);
        web.addJavascriptInterface(new Bridge(), "TabloViewApp");
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame() && !connecting) cantReach();
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                // Back from TabloView's first page leaves, rather than showing "Connecting…" again
                if (url != null && url.startsWith("http")) view.clearHistory();
            }
        });
        // The page on top; under it, the box's own player, shown only while it plays (in a box of its
        // own, so the Guide over live TV can make it smaller; the picture keeps its shape inside it)
        root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        videoBox = new FrameLayout(this);
        videoBox.setVisibility(View.GONE);
        video = new VideoView(this);
        video.setFocusable(false);
        videoBox.addView(video, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT, Gravity.CENTER));
        root.addView(videoBox, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        root.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);
        web.requestFocus();

        String address = prefs.getString("address", null);
        if (address == null) find();
        else open(address);
    }

    /** "Connecting to TabloView at …" while TabloView is asked (a few seconds at most), then its TV
     *  page through the network it's on; no answer: "Can't reach TabloView", which keeps checking.
     *  (Opening the page straight away left a black screen for minutes when nothing answered.) */
    private void open(final String address) {
        stopDirect();
        lost = false;
        handler.removeCallbacks(watch);
        dismiss();
        connecting = true;
        final int mine = ++attempt;
        String where = address.replaceFirst("^http://", "").replace("&", "&amp;").replace("<", "&lt;");
        web.loadDataWithBaseURL(null, "<!DOCTYPE html><html><body style=\"margin:0;background:#000;color:#ddd;"
                + "font:3vw sans-serif;display:flex;align-items:center;justify-content:center;height:100vh\">"
                + "<div>Connecting to TabloView at " + where + "…</div></body></html>", "text/html", "UTF-8", null);
        web.requestFocus();
        new Thread(() -> {
            String host = address.replaceFirst("^http://", "");
            String name = null;
            for (int i = 0; i < 3 && name == null && mine == attempt; i++) {
                name = tabloViewName(host);
                if (name == null && i < 2) sleep(1000);  // Wi-Fi waking up with the box
            }
            final String found = name;
            runOnUiThread(() -> {
                if (mine != attempt || isFinishing()) return;
                connecting = false;
                if (found == null) { cantReach(); return; }
                if (!found.isEmpty()) prefs.edit().putString("name", found).apply();
                bindTo(networkFor(host));
                web.loadUrl(address + "/tv");
                web.requestFocus();
            });
        }).start();
    }

    private void use(String address, String name) {
        SharedPreferences.Editor e = prefs.edit().putString("address", address);
        if (name == null || name.isEmpty()) e.remove("name"); else e.putString("name", name);
        e.apply();
        open(address);
    }

    private static void sleep(long ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException ignored) {
        }
    }

    // ---- The PC's address ----------------------------------------------------------------------

    /** Look for TabloView on the home network (every address on this TV's subnet, port 7070). */
    private void find() {
        dismiss();
        dialog = new AlertDialog.Builder(this)
                .setTitle("Finding TabloView")
                .setMessage("Looking for the computer running TabloView on your home network…")
                .setNegativeButton("Type the address", (d, w) -> ask())
                .setOnCancelListener(backOut)
                .show();
        final AlertDialog looking = dialog;
        new Thread(() -> {
            List<String[]> found = scan();
            runOnUiThread(() -> {
                if (dialog != looking || !dialog.isShowing()) return;  // typing the address instead, or Back
                dismiss();
                if (found.isEmpty()) notFound();
                else confirm(found);
            });
        }).start();
    }

    /** Ask before using what was found: anything on the network could answer like TabloView, and
     *  the PIN is typed into whatever it is. One computer: use it? Several: pick one. */
    private void confirm(List<String[]> found) {
        AlertDialog.Builder b = new AlertDialog.Builder(this)
                .setTitle(found.size() == 1 ? "Found TabloView" : "Found TabloView on " + found.size() + " computers")
                .setNegativeButton("Type the address", (d, w) -> ask())
                .setOnCancelListener(backOut);
        if (found.size() == 1) {
            String[] f = found.get(0);
            b.setMessage(describe(f) + "\n\nIs that the computer running your TabloView?")
                    .setPositiveButton("Use it", (d, w) -> use(f[0], f[1]))
                    .setNeutralButton("Look again", (d, w) -> find());
        } else {
            String[] items = new String[found.size()];
            for (int i = 0; i < items.length; i++) items[i] = describe(found.get(i));
            b.setItems(items, (d, i) -> use(found.get(i)[0], found.get(i)[1]));
        }
        dialog = b.show();
    }

    /** "On HPLAPTOP at 192.168.1.160:7070" (no name from TabloView before 1.2.9). */
    private static String describe(String[] f) {
        String where = f[0].replaceFirst("^http://", "");
        return f[1].isEmpty() ? "At " + where : "On " + f[1] + " at " + where;
    }

    private void notFound() {
        dialog = new AlertDialog.Builder(this)
                .setTitle("TabloView wasn't found")
                .setMessage("Check that the computer running TabloView is on, and that network access is turned on "
                        + "in TabloView (Settings → Desktop & network on the computer).")
                .setPositiveButton("Look again", (d, w) -> find())
                .setNegativeButton("Type the address", (d, w) -> ask())
                .setOnCancelListener(backOut)
                .show();
    }

    /** Type the address shown on the computer (Settings → Desktop & network), e.g. 192.168.1.50. */
    private void ask() {
        dismiss();
        final EditText input = new EditText(this);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        String now = prefs.getString("address", null);
        input.setText(now != null ? now.replaceFirst("^http://", "") : "192.168.");
        input.setSelection(input.getText().length());
        dialog = new AlertDialog.Builder(this)
                .setTitle("TabloView's address")
                .setMessage("As shown on the computer under Settings → Desktop & network, for example 192.168.1.50:7070")
                .setView(input)
                .setPositiveButton("Connect", (d, w) -> use(normalize(input.getText().toString()), null))
                .setNeutralButton("Find it for me", (d, w) -> find())
                .setOnCancelListener(backOut)
                .show();
    }

    private void cantReach() {
        stopDirect();
        connecting = false;
        attempt++;
        web.loadUrl("about:blank");
        lost = true;
        lostChecks = 0;
        showLost();
        handler.removeCallbacks(watch);
        handler.postDelayed(watch, 3000);
    }

    private void showLost() {
        dismiss();
        dialog = lostDialog = new AlertDialog.Builder(this)
                .setTitle("Can't reach TabloView")
                .setMessage("TabloView didn't answer at " + prefs.getString("address", "") + ". Check that the computer "
                        + "running it is on and awake, and that network access is turned on in TabloView. "
                        + "This TV keeps checking and opens TabloView as soon as it answers.")
                .setPositiveButton("Try again", (d, w) -> open(prefs.getString("address", "")))
                .setNeutralButton("Find it again", (d, w) -> find())
                .setNegativeButton("Type the address", (d, w) -> ask())
                .setOnCancelListener(d -> finish())
                .show();
    }

    /** While TabloView can't be reached, ask it every few seconds (in the background, so the question
     *  stays put) and open it again as soon as it answers, unless another question is being answered.
     *  Every sixth check (the first included), also look on the home network for the same computer
     *  (by its name) at another address: the router can give the PC a new one. Coming back to the
     *  app (after reconnecting the Wi-Fi, say) asks at once. */
    private void checkLost() {
        if (!lost) return;
        final String address = prefs.getString("address", "");
        final String name = prefs.getString("name", "");
        final boolean look = !name.isEmpty() && lostChecks++ % 6 == 0;
        new Thread(() -> {
            String reached = tabloViewName(address.replaceFirst("^http://", "")) != null ? address : null;
            if (reached == null && look) {
                for (String[] f : scan()) {
                    if (name.equals(f[1])) { reached = f[0]; break; }
                }
            }
            final String to = reached;
            runOnUiThread(() -> {
                if (!lost || isFinishing()) return;
                if (to != null && dialog == lostDialog && dialog != null && dialog.isShowing()) {
                    dismiss();
                    if (!to.equals(address)) prefs.edit().putString("address", to).apply();
                    open(to);
                } else {
                    handler.removeCallbacks(watch);
                    handler.postDelayed(watch, 5000);
                }
            });
        }).start();
    }

    /** Back on a question: to "Can't reach TabloView" if that's where it came from, to the page if one
     *  is showing, otherwise out of the app (nothing to go back to). */
    private final DialogInterface.OnCancelListener backOut = d -> {
        dialog = null;
        if (lost) showLost();
        else if (prefs.getString("address", null) == null) finish();
    };

    private void dismiss() {
        if (dialog != null && dialog.isShowing()) dialog.dismiss();
        dialog = null;
    }

    static String normalize(String typed) {
        String a = typed.trim().replaceAll("/+$", "").replaceAll("/tv$", "").replaceAll("/+$", "");
        if (!a.matches("^[a-zA-Z]+://.*")) a = "http://" + a;
        if (!a.matches("^[a-zA-Z]+://(\\[[^\\]]+\\]|[^/]+):\\d+.*")) a = a + ":" + PORT;
        return a;
    }

    // ---- Networks ------------------------------------------------------------------------------

    /** This TV's own home-network addresses, each with the network it's on (null: not known, so
     *  Android's main network is used). */
    private List<Object[]> ownAddresses() {
        List<Object[]> out = new ArrayList<>();
        try {
            for (Network n : cm.getAllNetworks()) {
                LinkProperties lp = cm.getLinkProperties(n);
                if (lp == null) continue;
                for (LinkAddress la : lp.getLinkAddresses()) {
                    InetAddress a = la.getAddress();
                    if (a instanceof Inet4Address && a.isSiteLocalAddress()) out.add(new Object[] {a, n, la.getPrefixLength()});
                }
            }
        } catch (Exception ignored) {
        }
        if (!out.isEmpty()) return out;
        try {  // No network details (shouldn't happen): this TV's addresses as before
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback()) continue;
                for (InetAddress a : Collections.list(ni.getInetAddresses())) {
                    if (a instanceof Inet4Address && a.isSiteLocalAddress()) out.add(new Object[] {a, null, 24});
                }
            }
        } catch (Exception ignored) {
        }
        return out;
    }

    /** The network whose subnet holds this address ("192.168.1.95:7070"), or null (a name, or an
     *  address elsewhere: Android's main network then). */
    private Network networkFor(String host) {
        String ip = host.replaceFirst(":\\d+$", "");
        if (!ip.matches("\\d+\\.\\d+\\.\\d+\\.\\d+")) return null;
        byte[] target;
        try {
            target = InetAddress.getByName(ip).getAddress();
        } catch (Exception e) {
            return null;
        }
        for (Object[] own : ownAddresses()) {
            if (own[1] != null && sameSubnet(((InetAddress) own[0]).getAddress(), target, (Integer) own[2])) return (Network) own[1];
        }
        return null;
    }

    static boolean sameSubnet(byte[] a, byte[] b, int prefix) {
        if (a.length != b.length) return false;
        for (int i = 0; i < a.length; i++) {
            int bits = Math.max(0, Math.min(8, prefix - i * 8));
            int mask = bits == 0 ? 0 : (0xff << (8 - bits)) & 0xff;
            if ((a[i] & mask) != (b[i] & mask)) return false;
        }
        return true;
    }

    /** The page (WebView) goes through this network from now on; null: Android's main network. */
    @SuppressWarnings("deprecation")
    private void bindTo(Network n) {
        try {
            if (Build.VERSION.SDK_INT >= 23) cm.bindProcessToNetwork(n);
            else ConnectivityManager.setProcessDefaultNetwork(n);
        } catch (Exception ignored) {  // the network just went away: the main one, then
        }
    }

    /** Every address on this TV's subnet(s) where TabloView answers its public status check, with the
     *  computer's name: {address, name}, in address order. Each subnet is searched through its own
     *  network (Wi-Fi, Ethernet, a tethered phone), not only Android's main one. */
    private List<String[]> scan() {
        List<String> hosts = new ArrayList<>();
        final List<Network> via = new ArrayList<>();
        for (Object[] own : ownAddresses()) {
            byte[] b = ((InetAddress) own[0]).getAddress();
            String prefix = (b[0] & 255) + "." + (b[1] & 255) + "." + (b[2] & 255) + ".";
            for (int i = 1; i < 255; i++) {
                if (i == (b[3] & 255) || hosts.contains(prefix + i)) continue;
                hosts.add(prefix + i);
                via.add((Network) own[1]);
            }
        }
        final String[][] found = new String[hosts.size()][];
        ExecutorService pool = Executors.newFixedThreadPool(48);
        for (int i = 0; i < hosts.size(); i++) {
            final int n = i;
            pool.execute(() -> {
                String name = tabloViewName(hosts.get(n), via.get(n));
                if (name != null) found[n] = new String[] {"http://" + hosts.get(n) + ":" + PORT, name};
            });
        }
        pool.shutdown();
        try {
            pool.awaitTermination(30, TimeUnit.SECONDS);
        } catch (InterruptedException ignored) {
        }
        pool.shutdownNow();
        List<String[]> out = new ArrayList<>();
        for (String[] f : found) if (f != null) out.add(f);
        return out;
    }

    /** The computer's name if TabloView answers there ("" from TabloView before 1.2.9), else null.
     *  Asked through the network the address is on. */
    private String tabloViewName(String host) {
        return tabloViewName(host, networkFor(host));
    }

    private static String tabloViewName(String host, Network via) {
        HttpURLConnection c = null;
        try {
            String where = host.matches(".*:\\d+$") ? host : host + ":" + PORT;
            URL url = new URL("http://" + where + "/api/lan/status");
            c = (HttpURLConnection) (via != null ? via.openConnection(url) : url.openConnection());
            c.setConnectTimeout(700);
            c.setReadTimeout(1500);
            if (c.getResponseCode() != 200) return null;
            byte[] buf = new byte[512];
            InputStream in = c.getInputStream();
            int n = in.read(buf);
            String body = n > 0 ? new String(buf, 0, n, "UTF-8") : "";
            if (!body.contains("\"pin_set\"") || !body.contains("\"signed_in\"")) return null;
            Matcher m = Pattern.compile("\"pc\"\\s*:\\s*\"([^\"]{0,64})\"").matcher(body);
            return m.find() ? m.group(1) : "";
        } catch (Exception e) {
            return null;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    // ---- The remote ------------------------------------------------------------------------------

    @Override
    public boolean dispatchKeyEvent(KeyEvent e) {
        int k = e.getKeyCode();
        if (k == KeyEvent.KEYCODE_BACK && connecting) {
            if (e.getAction() == KeyEvent.ACTION_UP) finish();
            return true;
        }
        if (k == KeyEvent.KEYCODE_BACK) {
            // The page decides (close the player, back a screen); from its first screen, leave
            if (e.getAction() == KeyEvent.ACTION_UP) {
                web.evaluateJavascript("window.tvBack ? String(tvBack()) : 'none'", v -> {
                    if (v == null || v.contains("false")) finish();
                    else if (v.contains("none")) {
                        if (web.canGoBack()) web.goBack(); else finish();
                    }
                });
            }
            return true;
        }
        if (k == KeyEvent.KEYCODE_MENU || k == KeyEvent.KEYCODE_SETTINGS) {
            if (e.getAction() == KeyEvent.ACTION_UP) ask();
            return true;
        }
        return super.dispatchKeyEvent(e);
    }

    // ---- The page's side -------------------------------------------------------------------------

    /** Called by TabloView's TV view (window.TabloViewApp). */
    class Bridge {
        /** While something plays, keep the TV from dimming or starting its screensaver. */
        @JavascriptInterface
        public void setPlaying(final boolean playing) {
            runOnUiThread(() -> {
                if (playing) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            });
        }

        /** The remote's Menu button changes the address; the page can offer it too. */
        @JavascriptInterface
        public void changeAddress() {
            runOnUiThread(MainActivity.this::ask);
        }

        @JavascriptInterface
        public String version() {
            return BuildConfig.VERSION;
        }

        /** What this box can play of the Tablo's antenna channels by itself (MPEG-2 video, Dolby
         *  Digital sound), as JSON: {"mpeg2":…, "ac3":…, "ac3Out":…}. ac3Out: no decoder, but the
         *  TV or receiver it's plugged into takes Dolby Digital as it is. */
        @JavascriptInterface
        public String directSupport() {
            return "{\"mpeg2\":" + hasDecoder("video/mpeg2") + ",\"ac3\":" + hasDecoder("audio/ac3")
                    + ",\"ac3Out\":" + dolbyOut() + "}";
        }

        /** Play this stream with the box's own player, full screen behind the page (which goes see-
         *  through over it). The page hears how it goes through window.tvDirectEvent. */
        @JavascriptInterface
        public void playDirect(final String url) {
            runOnUiThread(() -> startDirect(url));
        }

        @JavascriptInterface
        public void stopDirect() {
            runOnUiThread(MainActivity.this::stopDirect);
        }

        /** Where the picture goes, as parts of the screen (0 to 1); 0, 0, 1, 1 is full screen. */
        @JavascriptInterface
        public void directArea(final double x, final double y, final double w, final double h) {
            runOnUiThread(() -> placeDirect(x, y, w, h));
        }
    }

    // ---- Playing on this box ---------------------------------------------------------------------

    static boolean hasDecoder(String mime) {
        try {
            for (MediaCodecInfo info : new MediaCodecList(MediaCodecList.REGULAR_CODECS).getCodecInfos()) {
                if (info.isEncoder()) continue;
                for (String type : info.getSupportedTypes()) if (type.equalsIgnoreCase(mime)) return true;
            }
        } catch (Exception ignored) {
        }
        return false;
    }

    /** The TV or receiver on HDMI takes Dolby Digital (Android 6 and later can tell). */
    private boolean dolbyOut() {
        if (Build.VERSION.SDK_INT < 23) return false;
        try {
            AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            for (AudioDeviceInfo d : am.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
                for (int enc : d.getEncodings()) if (enc == AudioFormat.ENCODING_AC3) return true;
            }
        } catch (Exception ignored) {
        }
        return false;
    }

    private void startDirect(String url) {
        stopDirect();
        final int gen = ++directGen;
        directOn = true;
        web.setBackgroundColor(Color.TRANSPARENT);
        videoBox.setVisibility(View.VISIBLE);
        video.setOnPreparedListener(mp -> {
            if (gen != directGen) return;
            tell("prepared", "");
            video.start();
        });
        video.setOnInfoListener((mp, what, extra) -> {
            if (gen != directGen) return false;
            if (what == MediaPlayer.MEDIA_INFO_VIDEO_RENDERING_START) tell("playing", "");
            else if (what == MediaPlayer.MEDIA_INFO_BUFFERING_START) tell("buffering", "");
            else if (what == MediaPlayer.MEDIA_INFO_BUFFERING_END) tell("resumed", "");
            return false;
        });
        // true: no "Can't play this video" box of Android's own; the page falls back instead
        video.setOnErrorListener((mp, what, extra) -> {
            if (gen == directGen) {
                stopDirect();
                tell("error", what + "/" + extra);
            }
            return true;
        });
        video.setOnCompletionListener(mp -> {
            if (gen == directGen) tell("ended", "");
        });
        video.setVideoURI(Uri.parse(url));
        web.requestFocus();
    }

    private void stopDirect() {
        directGen++;
        if (!directOn) return;
        directOn = false;
        try {
            video.stopPlayback();
        } catch (Exception ignored) {
        }
        videoBox.setVisibility(View.GONE);
        web.setBackgroundColor(Color.BLACK);
    }

    private void placeDirect(double x, double y, double w, double h) {
        int width = root.getWidth(), height = root.getHeight();
        FrameLayout.LayoutParams lp;
        if (w >= 0.999 && h >= 0.999 || width == 0) {
            lp = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
        } else {
            lp = new FrameLayout.LayoutParams((int) Math.round(w * width), (int) Math.round(h * height), Gravity.TOP | Gravity.LEFT);
            lp.leftMargin = (int) Math.round(x * width);
            lp.topMargin = (int) Math.round(y * height);
        }
        videoBox.setLayoutParams(lp);
    }

    /** News for the page's player: prepared, playing, buffering, resumed, error, ended, stopped. */
    private void tell(String what, String detail) {
        web.evaluateJavascript("window.tvDirectEvent && tvDirectEvent('" + what + "','" + detail.replaceAll("[^0-9/-]", "") + "')", null);
    }

    @Override
    protected void onPause() {
        super.onPause();
        // Home on the remote: the box's player stops (the page closes its player and frees the tuner)
        if (directOn) {
            stopDirect();
            tell("stopped", "");
        }
        handler.removeCallbacks(watch);
        web.onPause();
        CookieManager.getInstance().flush();
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
        if (lost) {
            handler.removeCallbacks(watch);
            handler.post(watch);
        }
    }

    @Override
    protected void onDestroy() {
        stopDirect();
        handler.removeCallbacks(watch);
        lost = false;
        dismiss();
        web.destroy();
        super.onDestroy();
    }
}
