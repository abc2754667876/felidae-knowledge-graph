#!/usr/bin/env python3
"""Production smoke test: checks config, real tools, model output and UI actions."""
import json
import sys
import time
import urllib.request


def check(base, chat=True):
    with urllib.request.urlopen(base + '/api/v1/agent/status', timeout=10) as response:
        if json.load(response).get('data', {}).get('enabled') is not True:
            raise ValueError('Agent 未启用')
    if not chat:
        return
    request = urllib.request.Request(
        base + '/api/v1/agent/chat',
        data=json.dumps({'messages': [{'role': 'user', 'content':
            '请先调用工具查询雪豹的物种详情，再在图谱中定位雪豹，用一两句话介绍它。'}]}, ensure_ascii=False).encode(),
        headers={'Content-Type': 'application/json', 'Accept': 'text/event-stream'},
    )
    saw_tool = saw_action = saw_text = saw_done = False
    with urllib.request.urlopen(request, timeout=330) as response:
        if 'text/event-stream' not in response.headers.get('Content-Type', ''):
            raise ValueError('响应不是 SSE')
        event = ''
        total = 0
        deadline = time.monotonic() + 330
        while True:
            raw = response.readline((256 << 10) + 1)
            if not raw:
                break
            if len(raw) > 256 << 10 or time.monotonic() > deadline:
                raise ValueError('流响应超时或单帧过大')
            total += len(raw)
            if total > 2 << 20:
                raise ValueError('流响应过大')
            line = raw.decode().strip()
            if line.startswith('event:'):
                event = line[6:].strip()
            elif line.startswith('data:'):
                data = json.loads(line[5:])
                if event == 'error':
                    raise ValueError('Agent 返回错误：' + str(data.get('code', 'unknown')))
                if event == 'status' and data.get('phase') == 'tool_call' and data.get('tool') != 'control_canvas':
                    saw_tool = True
                if event == 'action':
                    saw_action = True
                if event == 'delta' and data.get('content', '').strip():
                    saw_text = True
                if event == 'done':
                    saw_done = bool(data.get('entities')) and bool(data.get('sources'))
                    break
    if not all((saw_tool, saw_action, saw_text, saw_done)):
        raise ValueError(f'链路不完整：tool={saw_tool} action={saw_action} text={saw_text} done={saw_done}')


if __name__ == '__main__':
    try:
        check(sys.argv[1].rstrip('/'), '--status-only' not in sys.argv[2:])
        print('Agent 验收通过')
    except Exception:
        # Never print upstream response bodies or credentials.
        print('Agent 验收失败，请在服务日志中检查错误类别和模型连接', file=sys.stderr)
        sys.exit(1)
