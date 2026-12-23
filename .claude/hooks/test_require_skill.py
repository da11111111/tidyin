import json
import os
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from require_skill import required

HOOK = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'require_skill.py')


def bash(command):
    return required('Bash', {'command': command})


def read(name, **extra):
    path = f'C:\\repo\\ai\\skills\\{name}\\SKILL.md'
    return {'type': 'assistant', 'message': {'content': [
        {'type': 'tool_use', 'name': 'Read', 'input': {'file_path': path, **extra}}]}}


def run(records, command='git push origin x'):
    with tempfile.TemporaryDirectory() as folder:
        transcript = os.path.join(folder, 't.jsonl')
        with open(transcript, 'w', encoding='utf-8') as out:
            out.writelines(json.dumps(record) + '\n' for record in records)
        event = {'tool_name': 'Bash', 'tool_input': {'command': command}, 'transcript_path': transcript}
        return subprocess.run([sys.executable, '-I', '-X', 'utf8', HOOK],
                              input=json.dumps(event).encode(), capture_output=True)


class Matching(unittest.TestCase):
    def test_operations_are_found_in_the_forms_used(self):
        for command in ['git push', 'cd /x && timeout 300 git push -u origin b 2>&1 | tail -3',
                        'git -C "C:/a b" merge develop', '[ $rc = 0 ] && cd .. && git commit -qm "x"',
                        'gh pr create --base develop', 'gh pr merge 46', 'gh workflow run ios-build.yml',
                        'gh repo edit a/b --visibility public', 'if true; then git push; fi',
                        'powershell.exe -NoProfile -File C:/s/cm.ps1 -Action start -Arg x',
                        'A=1 git push', '$x = $(git push)', 'git status\r\ngit push']:
            self.assertTrue(bash(command), command)

    def test_reading_and_mentioning_are_not_stopped(self):
        for command in ['git status', 'git log --oneline', 'git merge-base a b', 'gh pr view 46',
                        'gh run view 1', 'echo "git push"', 'grep -n "gh pr create" file',
                        "cat > f <<'EOF'\ngit push\nEOF", 'powershell.exe -File cm.ps1 -Action get -Arg x',
                        'gh repo view --json visibility']:
            self.assertEqual(bash(command), [], command)

    def test_only_product_code_edits_need_the_development_skill(self):
        self.assertTrue(required('Edit', {'file_path': 'C:\\w\\product\\src\\a.ts'}))
        self.assertEqual(required('Write', {'file_path': 'C:\\w\\product\\node_modules\\a\\b.js'}), [])
        self.assertEqual(required('Write', {'file_path': 'C:\\w\\scratchpad\\a.py'}), [])


class Blocking(unittest.TestCase):
    def test_blocks_until_read_and_again_after_a_summary(self):
        blocked = run([])
        self.assertEqual(blocked.returncode, 2)
        self.assertIn('tidyin-branch-strategy/SKILL.md', blocked.stderr.decode('utf-8'))
        self.assertEqual(run([read('tidyin-branch-strategy')]).returncode, 0)
        summarized = [read('tidyin-branch-strategy'), {'type': 'system', 'subtype': 'compact_boundary'}]
        self.assertEqual(run(summarized).returncode, 2)

    def test_a_partial_read_is_not_enough(self):
        self.assertEqual(run([read('tidyin-branch-strategy', limit=3)]).returncode, 2)

    def test_every_needed_skill_must_be_read(self):
        one = run([read('tidyin-pr-creation')], 'gh pr create')
        self.assertEqual(one.returncode, 2)
        both = [read('tidyin-pr-creation'), read('tidyin-ci-operations')]
        self.assertEqual(run(both, 'gh pr create').returncode, 0)

    def test_other_commands_pass_without_reading_anything(self):
        self.assertEqual(run([], 'git status').returncode, 0)


if __name__ == '__main__':
    unittest.main()
