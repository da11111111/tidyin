import json
import os
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from require_skill import ITEMS, publishing, record, required, unreviewed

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


def review(**changed):
    checks = {name: {'result': 'pass', 'evidence': 'read the diff'} for name in ITEMS}
    checks.update(changed)
    return {'qualityChecks': checks, 'unverified': []}


class Review(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.repo = os.path.join(self.folder.name, 'repo')
        os.makedirs(os.path.join(self.repo, 'product'))
        self.git('init', '-q')
        self.change('one')
        self.git('update-ref', 'refs/remotes/origin/develop', 'HEAD')

    def git(self, *arguments):
        subprocess.run(['git', '-C', self.repo, '-c', 'user.name=t', '-c', 'user.email=t@t', *arguments],
                       check=True, capture_output=True)

    def change(self, text):
        with open(os.path.join(self.repo, 'product', 'a.txt'), 'w') as out:
            out.write(text)
        self.git('add', '-A')
        self.git('commit', '-qm', text)

    def save(self, content):
        source = os.path.join(self.folder.name, 'review.json')
        with open(source, 'w', encoding='utf-8') as out:
            json.dump(content, out)
        record(self.repo, source)

    def test_code_that_differs_from_develop_needs_a_record_for_exactly_that_code(self):
        self.assertEqual(unreviewed('git push', self.repo), [])
        self.change('two')
        self.assertTrue(unreviewed('git push -u origin b', self.repo))
        self.save(review())
        self.assertEqual(unreviewed('git push', self.repo), [])
        self.change('three')
        self.assertTrue(unreviewed('git push', self.repo))

    def test_a_build_of_a_branch_is_checked_too(self):
        self.change('two')
        self.git('branch', 'feature')
        command = 'powershell -File C:/s/cm.ps1 -Action start -Arg feature'
        self.assertTrue(unreviewed(command, self.repo))
        self.save(review())
        self.assertEqual(unreviewed(command, self.repo), [])

    def test_a_failed_or_empty_item_is_not_recorded(self):
        for bad in [{'result': 'fail', 'evidence': 'x'}, {'result': 'pass', 'evidence': ' '}]:
            with self.assertRaises(SystemExit):
                self.save(review(safety=bad))

    def test_the_directory_is_taken_from_the_command(self):
        self.assertEqual(publishing('cd /c/w && git push'), [('/c/w', None)])
        self.assertEqual(publishing('git -C "C:/a b" push'), [('C:/a b', None)])
        self.assertEqual(publishing('git commit -m x'), [])
        self.assertEqual(publishing("$s='C:/x/cm.ps1'; powershell -File $s -Action start -Arg b"), [(None, 'b')])


if __name__ == '__main__':
    unittest.main()
