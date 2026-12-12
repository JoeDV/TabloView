try:
    from . import _test_env  # noqa: F401
except ImportError:
    import _test_env  # noqa: F401

import subprocess
import unittest
from pathlib import Path
from unittest import mock

from app import encoders
from app.transcode import TranscodeManager


class PlayExportTests(unittest.TestCase):
    """Play on the Downloads page: an Original export is converted from the file on this PC."""

    def plan(self):
        return {"encoder": encoders.cpu_fallback(), "smooth": False, "quality": "auto", "size": None,
                "frame_previews": False}

    def test_a_file_is_read_at_full_speed_and_ends_itself(self):
        cmd = TranscodeManager()._build_cmd("C:/Exports/Show.mp4", 0, False, self.plan(), Path("s"), local=True)
        self.assertNotIn("-readrate", cmd)  # (only the Tablo needs sparing)
        self.assertNotIn("-live_start_index", cmd)  # an HLS option: FFmpeg refuses it for an MP4
        flags = cmd[cmd.index("-hls_flags") + 1]
        self.assertNotIn("omit_endlist", flags)  # nothing restarts it, so FFmpeg writes the end itself
        self.assertEqual(cmd[cmd.index("-hls_playlist_type") + 1], "event")
        self.assertEqual(cmd[cmd.index("-i") + 1], "C:/Exports/Show.mp4")

    def test_a_recording_still_paced(self):
        cmd = TranscodeManager()._build_cmd("http://tablo/p.m3u8", 0, False, self.plan(), Path("s"))
        self.assertIn("-readrate", cmd)
        self.assertIn("omit_endlist", cmd[cmd.index("-hls_flags") + 1])

    def test_probe_reads_codecs_and_length(self):
        err = ("Input #0, mov,mp4, from 'x.mp4':\n  Duration: 01:02:03.50, start: 0.000000, bitrate: 9000 kb/s\n"
               "  Stream #0:0[0x1](und): Video: mpeg2video (Main) (mp4v / 0x7634706D), yuv420p, 1920x1080\n"
               "  Stream #0:1[0x2](und): Audio: ac3 (ac-3 / 0x332D6361), 48000 Hz, 5.1(side), fltp, 384 kb/s\n")
        done = subprocess.CompletedProcess([], 1, "", err)
        with mock.patch("app.transcode.subprocess.run", return_value=done):
            info = TranscodeManager.probe_file(Path("x.mp4"))
        self.assertEqual(info, {"video": "mpeg2video", "audio": "ac3", "seconds": 3723})

    def test_probe_without_ffmpeg_answers_empty(self):
        with mock.patch("app.transcode.subprocess.run", side_effect=OSError):
            self.assertEqual(TranscodeManager.probe_file(Path("x.mp4")), {"video": "", "audio": "", "seconds": 0})


if __name__ == "__main__":
    unittest.main()
