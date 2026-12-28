import unittest
from types import SimpleNamespace

from probe import read_visible_text


class CaptureTests(unittest.TestCase):
    def test_whole_window_preserves_separate_labels(self):
        # The single-block pass merged the host list with its details on beta.3.
        def recognize(args):
            mode = args[args.index('--psm') + 1]
            return SimpleNamespace(stdout={
                '6': 'OTA retained Linunt host Auth Group Last used Created',
                '11': 'Auth\n\nOTA retained Linux host\n\nPassword',
            }[mode])

        text, visible = read_visible_text(recognize, 'image.png', 'frame', 'OTA retained Linux host')
        self.assertTrue(visible)
        self.assertIn('OTA retained Linux host', text)
        self.assertFalse(read_visible_text(recognize, 'image.png', 'frame', 'another host')[1])

    def test_cropped_control_still_requires_the_full_label(self):
        def recognize(args):
            self.assertEqual(args[args.index('--psm') + 1], '6')
            return SimpleNamespace(stdout='Download and\ninstall')

        for role in ('push button', 'list item', 'page tab'):
            with self.subTest(role=role):
                self.assertTrue(read_visible_text(recognize, 'crop.png', role, 'Download and install')[1])
                self.assertFalse(read_visible_text(recognize, 'crop.png', role, 'Download and restart')[1])
