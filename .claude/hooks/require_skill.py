"""PreToolUse hook: stop an operation until its tidyin skill has been read in this conversation.

Exit 0 lets the tool run, exit 2 blocks it and shows the message to Claude.
It only knows whether the file was read, not whether it was followed.
"""
import json
import os
import re
import sys

REPOSITORY = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))).replace('\\', '/')

PR = ['tidyin-pr-creation', 'tidyin-ci-operations']
BRANCH = ['tidyin-branch-strategy']
CI_START = ['tidyin-ci-start', 'tidyin-ci-operations']
CI = ['tidyin-ci-operations']
DEVELOPMENT = ['tidyin-development']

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
    needed = required(event.get('tool_name'), event.get('tool_input') or {})
    if not needed:
        return 0
    missing = [name for name in needed if name not in read_skills(event['transcript_path'])]
    if not missing:
        return 0
    paths = '\n'.join(f'- {REPOSITORY}/ai/skills/{name}/SKILL.md' for name in missing)
    sys.stderr.write('この操作の前に、次のスキルをReadで全文読んでから、もう一度実行してください。\n' + paths + '\n')
    return 2


if __name__ == '__main__':
    sys.exit(main())
