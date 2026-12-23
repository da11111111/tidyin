"""PreToolUse hook: stop an operation until its tidyin skill has been read in this conversation.

Exit 0 lets the tool run, exit 2 blocks it and shows the message to Claude.
It only knows whether the file was read, not whether it was followed.

Publishing product code (push, pull request, IPA or CI start) also needs a review record for exactly that
code: `python require_skill.py record <worktree> <review.json>`. It checks that every item is filled in and
none failed; it cannot tell how careful the review was.
"""
import json
import os
import re
import subprocess
import sys

REPOSITORY = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))).replace('\\', '/')

PR = ['tidyin-pr-creation', 'tidyin-ci-operations']
BRANCH = ['tidyin-branch-strategy']
CI_START = ['tidyin-ci-start', 'tidyin-ci-operations']
CI = ['tidyin-ci-operations']
DEVELOPMENT = ['tidyin-development']
ITEMS = ['designPrinciples', 'specConsistency', 'regressionPrevention', 'codeQuality', 'safety', 'performance',
         'testQuality']
REVIEW = ['tidyin-review-' + name for name in ('quality', 'design-principles', 'spec-consistency',
          'regression-prevention', 'code-quality', 'safety', 'performance', 'test-quality')]

GIT = r'^git(?:\s+-[Cc]\s+(?:"[^"]*"|\'[^\']*\'|\S+))*\s+'
RULES = [
    (GIT + r'(?:push|merge)(?=[\s)}]|$)', BRANCH),
    (GIT + r'commit(?=[\s)}]|$)', DEVELOPMENT),
    (r'^gh\s+pr\s+(?:create|edit)\b', PR),
    (r'^gh\s+pr\s+merge\b', BRANCH + CI),
    (r'^gh\s+workflow\s+run\b', CI_START),
    (r'^gh\s+run\s+(?:rerun|cancel|download)\b', CI),
    (r'^gh\s+repo\s+edit\b.*--visibility', CI),
    (r'\bcm\.ps1\b.*-Action\s+(?:start|download|cancel)\b', CI),
    (r'\bcodemagic\.io/api\b', CI),
    (r'\brequire_skill\.py["\']?\s+record\b', REVIEW),
]
# Words that may stand in front of the command itself.
PREFIX = re.compile(r'^(?:(?:then|do|else|&|!)\s+|timeout\s+\S+\s+|[A-Za-z_]\w*=(?:"[^"]*"|\'[^\']*\'|\S*)\s+|[({]\s*)+')
HEREDOC = re.compile(r'<<-?\s*([\'"]?)(\w+)\1[^\n]*\n.*?\n[ \t]*\2[ \t]*(?=\n|$)', re.S)
CODE = re.compile(r'/product/(?:app|src|modules|tests|scripts)/')


def required(tool, data):
    if tool in ('Edit', 'Write'):
        path = str(data.get('file_path', '')).replace('\\', '/')
        return DEVELOPMENT if CODE.search(path) else []
    command = HEREDOC.sub('', str(data.get('command', '')).replace('\r\n', '\n'))
    skills = []
    for part in re.split(r'&&|\|\||[;|\n]|\$\(', command):
        part = PREFIX.sub('', part.strip())
        for pattern, names in RULES:
            if re.search(pattern, part):
                skills += [name for name in names if name not in skills]
    return skills


def publishing(command):
    """(directory words, branch or None) for each part of the command that sends product code out."""
    command = HEREDOC.sub('', command.replace('\r\n', '\n'))
    directory, found = None, []
    for part in re.split(r'&&|\|\||[;|\n]|\$\(', command):
        part = PREFIX.sub('', part.strip())
        moved = re.match(r'(?:cd|Set-Location)\s+(?:"([^"]+)"|\'([^\']+)\'|(\S+))', part)
        if moved:
            directory = next(group for group in moved.groups() if group)
            continue
        build = 'cm.ps1' in command and re.search(r'-Action\s+start\b(?:.*-Arg\s+["\']?([\w./-]+))?', part)
        if build:
            found.append((directory, build.group(1) or 'develop'))
        elif re.search(GIT + r'push(?=[\s)}]|$)', part) or re.search(r'^gh\s+(?:pr\s+create|workflow\s+run)\b', part):
            inside = re.search(r'\s-C\s+(?:"([^"]+)"|\'([^\']+)\'|(\S+))', part)
            found.append((next(group for group in inside.groups() if group) if inside else directory, None))
    return found


def git(directory, *arguments):
    done = subprocess.run(['git', '-C', directory, *arguments], capture_output=True, text=True)
    return done.stdout.strip() if done.returncode == 0 else ''


def windows(path):
    return re.sub(r'^/([A-Za-z])/', lambda drive: drive.group(1).upper() + ':/', path)


def record_file(directory, tree):
    common = git(directory, 'rev-parse', '--path-format=absolute', '--git-common-dir')
    return os.path.join(common, 'tidyin-review', tree + '.json')


def unreviewed(command, cwd):
    """The product trees about to be published that no review record covers."""
    missing = []
    for directory, branch in publishing(command):
        directory = os.path.join(cwd or REPOSITORY, windows(directory)) if directory else cwd or REPOSITORY
        if not git(directory, 'rev-parse', '--git-dir'):
            directory = REPOSITORY
        refs = [f'origin/{branch}', branch] if branch else ['HEAD']
        tree = next((found for ref in refs if (found := git(directory, 'rev-parse', '--verify', '-q', f'{ref}:product'))), '')
        if tree and tree != git(directory, 'rev-parse', '--verify', '-q', 'origin/develop:product') \
                and not os.path.exists(record_file(directory, tree)):
            missing.append((directory, tree))
    return missing


def record(directory, source):
    with open(source, encoding='utf-8') as stream:
        review = json.load(stream)
    checks = review.get('qualityChecks') or {}
    for name in ITEMS:
        item = checks.get(name) or {}
        if item.get('result') not in ('pass', 'fail', 'unverified') or not str(item.get('evidence', '')).strip():
            raise SystemExit(f'{name}: result (pass / fail / unverified) と evidence が必要です')
        if item['result'] == 'fail':
            raise SystemExit(f'{name} が fail です。直してからレビューし直してください')
    if not isinstance(review.get('unverified'), list):
        raise SystemExit('unverified（未検証事項の配列。なければ空）が必要です')
    directory = windows(directory)
    if git(directory, 'status', '--porcelain', '--', ':/product'):
        raise SystemExit('product に未コミットの変更があります。コミットしてから記録してください')
    tree = git(directory, 'rev-parse', '--verify', '-q', 'HEAD:product')
    if not tree:
        raise SystemExit(f'{directory} に product がありません')
    target = record_file(directory, tree)
    os.makedirs(os.path.dirname(target), exist_ok=True)
    with open(target, 'w', encoding='utf-8') as out:
        json.dump(review, out, ensure_ascii=False, indent=2)
    print('レビュー記録: ' + target)


def read_skills(transcript):
    """Skills read in full since the conversation was last summarized."""
    found = set()
    with open(transcript, encoding='utf-8', errors='replace') as lines:
        for line in lines:
            if '"compact_boundary"' not in line and 'SKILL.md' not in line:
                continue
            try:
                record = json.loads(line)
            except ValueError:
                continue
            if record.get('subtype') == 'compact_boundary':
                found.clear()
                continue
            content = (record.get('message') or {}).get('content')
            if record.get('type') != 'assistant' or not isinstance(content, list):
                continue
            for block in content:
                if not isinstance(block, dict) or block.get('type') != 'tool_use' or block.get('name') != 'Read':
                    continue
                data = block.get('input') or {}
                path = str(data.get('file_path', '')).replace('\\', '/')
                match = re.search(r'/ai/skills/([\w-]+)/SKILL\.md$', path)
                if match and not data.get('offset') and not data.get('limit'):
                    found.add(match.group(1))
    return found


def main():
    sys.stderr.reconfigure(encoding='utf-8')
    event = json.loads(sys.stdin.buffer.read().decode('utf-8'))
    data = event.get('tool_input') or {}
    needed = required(event.get('tool_name'), data)
    if event.get('tool_name') in ('Bash', 'PowerShell'):
        stale = unreviewed(str(data.get('command', '')), event.get('cwd'))
        if stale:
            sys.stderr.write('このコードはレビュー記録がありません。tidyin-review-quality と7項目を読んで差分をレビューし、\n'
                             f'python -I -X utf8 {REPOSITORY}/.claude/hooks/require_skill.py record <worktree> <review.json>\n'
                             'で記録してから、もう一度実行してください。対象: ' + ', '.join(d for d, _ in stale) + '\n')
            return 2
    if not needed:
        return 0
    missing = [name for name in needed if name not in read_skills(event['transcript_path'])]
    if not missing:
        return 0
    paths = '\n'.join(f'- {REPOSITORY}/ai/skills/{name}/SKILL.md' for name in missing)
    sys.stderr.write('この操作の前に、次のスキルをReadで全文読んでから、もう一度実行してください。\n' + paths + '\n')
    return 2


if __name__ == '__main__':
    if sys.argv[1:2] == ['record']:
        sys.stdout.reconfigure(encoding='utf-8')
        sys.stderr.reconfigure(encoding='utf-8')
        record(*sys.argv[2:4])
        sys.exit(0)
    sys.exit(main())
