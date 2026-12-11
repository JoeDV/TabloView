"""Which H.264 encoder to use for in-browser playback, and the FFmpeg settings for it.

Measured on a 1080i broadcast recording (i7-1165G7, 60 s clip): the old setting (x264 ultrafast,
CRF 28) was visibly blocky (SSIM 0.948); x264 veryfast/CRF 22 and Intel Quick Sync both reach 0.957,
Quick Sync at 6.5x real time (4.1x at 60 fps) without loading the CPU. So: use a graphics-chip
encoder when this PC has one that works, otherwise x264 veryfast.

Each hardware encoder is tried once with a 1-second test encode (cached for the session); one that
fails, here or later on a real stream, is skipped from then on.
"""

import os
import subprocess
import sys
import threading
from typing import Any, Dict, List, Optional

from .config import FFMPEG_PATH

NO_WINDOW = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0

# Quick Sync with frames arriving at broadcast pace (from the Tablo) failed with "device failed (-17)"
# within 20-30 s on an i7-1165G7 (Intel driver 30.0.101.1191, 2021); at full speed from a file it
# didn't. With these it ran 2+ minutes of real streams and 12 paced runs without failing, and the
# output is bit-for-bit the same.
QSV_STABLE = ["-async_depth", "1", "-low_power", "0"]

# Linux: VAAPI, the graphics chip through its VA driver (Intel, also AMD). A Docker user's Comet Lake
# (UHD 630, 2026-11-21) encoded with h264_vaapi on the host while Quick Sync failed (its runtime for
# that generation isn't packaged any more). Frames are uploaded to the chip at the end of the filters
# (VAAPI_UPLOAD), and the device is a global option, which FFmpeg accepts among the output's options.
VAAPI_DEVICE = ["-vaapi_device", os.getenv("TABLOVIEW_VAAPI_DEVICE") or "/dev/dri/renderD128"]
VAAPI_UPLOAD = ",format=nv12,hwupload"

# Apple's encoder copies the broadcast's closed captions into its video by default (-a53cc), and on
# real broadcasts that stopped FFmpeg seconds in with "Invalid data found" (exit code 183 on a Mac):
# a forum user's M1 MacBook Air fell back to the CPU on every recording (2026-12-11). The startup test
# (a test picture, no captions) passed. TabloView treats Apple's video as having no captions anyway
# (CAPTIONS_KEPT), so nothing is lost.
VT_NO_CC = ["-a53cc", "0"]

# name -> (label, encoder args at normal quality, args at best quality, pixel format), in preference
# order. An NVIDIA card comes before Intel's graphics: a PC with both (a forum user's i9-9900 with
# UHD 630 and an RTX 4070, 2026-11-28) converted recordings on Quick Sync at 60 fps barely faster
# than real time, so skipping ahead in a recording kept starting the stream again
HARDWARE = {
    "nvenc": ("NVIDIA NVENC",
              ["-c:v", "h264_nvenc", "-preset", "p4", "-rc", "vbr", "-cq", "23", "-b:v", "0", "-forced-idr", "1"],
              ["-c:v", "h264_nvenc", "-preset", "p6", "-rc", "vbr", "-cq", "20", "-b:v", "0", "-forced-idr", "1"], "yuv420p"),
    "qsv": ("Intel Quick Sync",
            ["-c:v", "h264_qsv", *QSV_STABLE, "-preset", "veryfast", "-global_quality", "22", "-forced_idr", "1"],
            ["-c:v", "h264_qsv", *QSV_STABLE, "-preset", "medium", "-global_quality", "19", "-forced_idr", "1"], "nv12"),
    # Constant QP: every VA driver has it. 23/20 by analogy with the others (untested on real streams)
    "vaapi": ("VAAPI (graphics chip)",
              [*VAAPI_DEVICE, "-c:v", "h264_vaapi", "-rc_mode", "CQP", "-qp", "23"],
              [*VAAPI_DEVICE, "-c:v", "h264_vaapi", "-rc_mode", "CQP", "-qp", "20"], None),
    # Some chips encode H.264 only in low-power mode (Intel's free driver, for example)
    "vaapi_lp": ("VAAPI (graphics chip, low power)",
                 [*VAAPI_DEVICE, "-c:v", "h264_vaapi", "-low_power", "1", "-rc_mode", "CQP", "-qp", "23"],
                 [*VAAPI_DEVICE, "-c:v", "h264_vaapi", "-low_power", "1", "-rc_mode", "CQP", "-qp", "20"], None),
    "amf": ("AMD AMF",
            ["-c:v", "h264_amf", "-quality", "balanced", "-rc", "cqp", "-qp_i", "22", "-qp_p", "24"],
            ["-c:v", "h264_amf", "-quality", "quality", "-rc", "cqp", "-qp_i", "19", "-qp_p", "21"], "yuv420p"),
    # Macs: Apple's encoder (Homebrew's FFmpeg has it). Until 1.2.4 Macs always encoded on the CPU;
    # a 2-hour export took 30 minutes on an M2. A bitrate rather than -q:v, which only Apple Silicon
    # accepts; 8 Mb/s is about what Quick Sync's quality 22 gives for 1080 broadcast TV.
    # No captions (-a53cc 0, see VT_NO_CC).
    "videotoolbox": ("Apple VideoToolbox",
                     ["-c:v", "h264_videotoolbox", *VT_NO_CC, "-b:v", "8M", "-maxrate", "12M", "-bufsize", "16M"],
                     ["-c:v", "h264_videotoolbox", *VT_NO_CC, "-b:v", "12M", "-maxrate", "16M", "-bufsize", "24M"], "nv12"),
}
# Which encoders are worth testing where: Apple's only exists on Macs, and the others not there;
# VAAPI only on Linux
PLATFORM_ENCODERS = {"darwin": ["videotoolbox"]}
LINUX_ONLY = {"vaapi", "vaapi_lp"}
CPU = ("CPU (x264)", ["-c:v", "libx264", "-preset", "veryfast", "-crf", "22"],
       ["-c:v", "libx264", "-preset", "faster", "-crf", "20"], "yuv420p")
FASTEST = ("CPU (x264, fastest)", ["-c:v", "libx264", "-preset", "ultrafast", "-crf", "26"], None, "yuv420p")

# MP4 exports aim for a smaller file rather than encoding speed. Measured on a 60 s 1080i recording
# (original broadcast video 3.2 GB/hour): Quick Sync medium/26 gives 2.2 GB/hour at SSIM 0.954
# (playback's veryfast/22 is 3.7 GB/hour, larger than the original); x264 faster/CRF 25 gives
# 2.3 GB/hour at 0.956 but only at about real time. NVENC/AMF values are by analogy, untested.
EXPORT_ARGS = {
    "qsv": ["-c:v", "h264_qsv", *QSV_STABLE, "-preset", "medium", "-global_quality", "26"],
    "nvenc": ["-c:v", "h264_nvenc", "-preset", "p5", "-rc", "vbr", "-cq", "26", "-b:v", "0"],
    "amf": ["-c:v", "h264_amf", "-quality", "quality", "-rc", "cqp", "-qp_i", "25", "-qp_p", "27"],
    "vaapi": [*VAAPI_DEVICE, "-c:v", "h264_vaapi", "-rc_mode", "CQP", "-qp", "26"],
    "vaapi_lp": [*VAAPI_DEVICE, "-c:v", "h264_vaapi", "-low_power", "1", "-rc_mode", "CQP", "-qp", "26"],
    # About 2.2 GB per hour, like the others
    "videotoolbox": ["-c:v", "h264_videotoolbox", *VT_NO_CC, "-b:v", "5M", "-maxrate", "8M", "-bufsize", "10M"],
    "cpu": ["-c:v", "libx264", "-preset", "faster", "-crf", "25"],
}

_working: Optional[List[str]] = None
_failed: set = set()
_lock = threading.Lock()


def _test(name: str) -> bool:
    _, args, _, pix = HARDWARE[name]
    enc = {"name": name, "args": args, "pix_fmt": pix}
    cmd = [FFMPEG_PATH, "-hide_banner", "-loglevel", "error", "-f", "lavfi",
           "-i", "testsrc2=size=1920x1080:rate=30", "-t", "1", *video_args(enc, "null"), "-f", "null", "-"]
    try:
        return subprocess.run(cmd, capture_output=True, timeout=20, creationflags=NO_WINDOW).returncode == 0
    except Exception:
        return False


def candidates(platform: str = sys.platform) -> List[str]:
    """The hardware encoders to test on this kind of computer, in preference order."""
    if platform in PLATFORM_ENCODERS:
        return PLATFORM_ENCODERS[platform]
    elsewhere = {e for names in PLATFORM_ENCODERS.values() for e in names}
    return [n for n in HARDWARE if n not in elsewhere and (platform.startswith("linux") or n not in LINUX_ONLY)]


def detect() -> List[str]:
    """Hardware encoders that work on this PC (tested once, in preference order)."""
    global _working
    with _lock:
        if _working is None:
            # TABLOVIEW_NO_HW_ENCODE=1 forces CPU encoding (troubleshooting)
            _working = [] if os.getenv("TABLOVIEW_NO_HW_ENCODE") else [n for n in candidates() if _test(n)]
            print(f"[Encoders] Hardware H.264 encoders: {', '.join(HARDWARE[n][0] for n in _working) or 'none'}")
        return [n for n in _working if n not in _failed]


def mark_failed(name: str) -> None:
    if name in HARDWARE:
        _failed.add(name)
        print(f"[Encoders] {HARDWARE[name][0]} failed on a stream; using the next option from now on")


# Settings → Playback → Video encoder: "auto" (the first in HARDWARE's order that works), one of
# HARDWARE's names, or "cpu". A laptop with NVIDIA and Intel graphics can keep the NVIDIA card asleep
def preferred() -> str:
    from .settings import load_settings
    return str(load_settings().get("video_encoder") or "auto")


def choose(quality: str = "auto", prefer: Optional[str] = None) -> Dict[str, Any]:
    """{'name', 'label', 'hardware', 'args', 'pix_fmt'} for quality 'auto', 'best' or 'fastest'.
    prefer: an encoder to use if it works (default: the setting); otherwise the first that does."""
    if quality == "fastest":
        label, args, _, pix = FASTEST
        return {"name": "fastest", "label": label, "hardware": False, "args": args, "pix_fmt": pix}
    best = quality == "best"
    prefer = prefer or preferred()
    hw = [] if prefer == "cpu" else detect()
    if prefer in hw:
        hw = [prefer] + [n for n in hw if n != prefer]
    if hw:
        label, normal, high, pix = HARDWARE[hw[0]]
        return {"name": hw[0], "label": label, "hardware": True, "args": high if best else normal, "pix_fmt": pix}
    label, normal, high, pix = CPU
    return {"name": "cpu", "label": label, "hardware": False, "args": high if best else normal, "pix_fmt": pix}


# Encoders that keep the broadcast's closed captions (FFmpeg's a53cc, on by default). AMD's and Apple's
# have no such option and drop them: checked 2026-11-06 on the user's AMD mini PC, The Amazing Race
# (CBS) converted with AMF had no captions where Quick Sync's copy had them. VAAPI's encoder writes them
# too (its -sei option includes a53_cc by default); it was missing here only because it came later, and
# split view's second channel, which always asks for captions, went to the CPU on Intel Linux servers
# (a forum user's Docker box: 99% CPU with two channels)
CAPTIONS_KEPT = {"qsv", "nvenc", "vaapi", "vaapi_lp", "cpu", "fastest"}


def keeps_captions(enc: Optional[Dict[str, Any]]) -> bool:
    """True if video from this encoder carries the captions (None: the video is copied, captions and all)."""
    return enc is None or enc["name"] in CAPTIONS_KEPT


def cpu_fallback(quality: str = "auto") -> Dict[str, Any]:
    label, normal, high, pix = CPU
    return {"name": "cpu", "label": label, "hardware": False,
            "args": high if quality == "best" else normal, "pix_fmt": pix}


# Away from home (Settings → Playback): a smaller picture at a capped bitrate, for watching over
# Tailscale on a slow connection (a forum request for Tablo Connect's 480p). setting -> (height, kb/s)
AWAY_PICTURES = {"720": (720, 3000), "480": (480, 1200)}


def capped(enc: Dict[str, Any], kbps: int) -> Dict[str, Any]:
    """The same encoder held to about kbps (peaks to 1.5x): the quality-based settings above have no
    ceiling, which is what a slow connection needs."""
    rate = ["-b:v", f"{kbps}k", "-maxrate", f"{kbps * 3 // 2}k", "-bufsize", f"{kbps * 2}k"]
    args = {
        "qsv": ["-c:v", "h264_qsv", *QSV_STABLE, "-preset", "veryfast", *rate, "-forced_idr", "1"],
        "nvenc": ["-c:v", "h264_nvenc", "-preset", "p4", "-rc", "vbr", *rate, "-forced-idr", "1"],
        "amf": ["-c:v", "h264_amf", "-quality", "balanced", "-rc", "vbr_peak", *rate],
        "vaapi": [*VAAPI_DEVICE, "-c:v", "h264_vaapi", "-rc_mode", "VBR", *rate],
        "vaapi_lp": [*VAAPI_DEVICE, "-c:v", "h264_vaapi", "-low_power", "1", "-rc_mode", "VBR", *rate],
        "videotoolbox": ["-c:v", "h264_videotoolbox", *VT_NO_CC, *rate],
    }.get(enc["name"])
    if args is None:
        # x264: its quality setting, with a ceiling (-b:v would switch it to bitrate mode)
        args = ["-c:v", "libx264", "-preset", "ultrafast" if enc["name"] == "fastest" else "veryfast",
                "-crf", "23", *rate[2:]]
    return {**enc, "args": args}


def video_filter(enc: Dict[str, Any], chain: str) -> str:
    """The video filters, then (VAAPI) the upload of each frame to the graphics chip."""
    return chain + VAAPI_UPLOAD if enc["name"] in LINUX_ONLY else chain


def pix_fmt_args(enc: Dict[str, Any]) -> List[str]:
    """-pix_fmt for the encoder (VAAPI: none, the uploaded frames are already the chip's)."""
    return ["-pix_fmt", enc["pix_fmt"]] if enc.get("pix_fmt") else []


def video_args(enc: Dict[str, Any], chain: str) -> List[str]:
    """-vf, the encoder and its pixel format, for an output converted with enc."""
    return ["-vf", video_filter(enc, chain), *enc["args"], *pix_fmt_args(enc)]


def for_export(enc: Dict[str, Any]) -> Dict[str, Any]:
    """The same encoder with the smaller-file export settings."""
    return {**enc, "args": EXPORT_ARGS.get(enc["name"], EXPORT_ARGS["cpu"])}


def detect_in_background() -> None:
    """Run the one-time test at startup so the first playback doesn't wait for it."""
    threading.Thread(target=detect, name="encoder-detect", daemon=True).start()
