"""Smoke test against a running Relay NDR Rescue URL."""
import json
import sys
from datetime import datetime, timedelta, timezone
import urllib.request
from concurrent.futures import ThreadPoolExecutor

base = sys.argv[1].rstrip('/')

def request(path, body=None, auth=None):
    headers = {'Accept': 'application/json'}
    if auth:
        headers['Authorization'] = 'Bearer ' + auth
    payload = None
    if body is not None:
        payload = json.dumps(body).encode()
        headers['Content-Type'] = 'application/json'
    req = urllib.request.Request(base + '/api/' + path, payload, headers=headers)
    with urllib.request.urlopen(req, timeout=25) as res:
        return json.load(res)

if __name__ == '__main__':
    with urllib.request.urlopen(base + '/', timeout=25) as root:
        assert root.status == 200 and b'Relay' in root.read()
    health = request('health')
    assert health['mode'] == 'live' and health['external_tms'] is True and health['eval_enabled'] is True
    print('Unauthenticated page and live health OK:', health)

    key = request('demo', {'empty': True})['key']
    start = request('eval/conversations', {'awb': 'SIM1001', 'tms_api_key': key})
    assert set(start) == {'conversation_id', 'messages'} and start['messages'][0]['text']
    path = 'eval/conversations/' + start['conversation_id'] + '/messages'
    # There are no Sunday deliveries, so ask for the day after when tomorrow (IST) is one.
    tomorrow = datetime.now(timezone(timedelta(hours=5, minutes=30))) + timedelta(days=1)
    first = 'Parso subah' if tomorrow.weekday() == 6 else 'Kal subah'
    for text in [first, 'Subah nahi, shaam ko', 'Haan', 'Haan']:
        reply = request(path, {'text': text})
        assert set(reply) == {'messages'}
    inbox = request('inbox', {}, key)['cases']
    assert len(inbox) == 1 and inbox[0]['verified']['slot'].startswith('Evening')
    assert sum(e['label'] == 'Write submitted' for e in inbox[0]['events']) == 1
    print('Evaluation routes OK. One verified evening update after two confirmations.')

    def run(scenario):
        output = request('replay', {'scenario': scenario}, key)
        assert output['passed'], scenario
        return scenario, output['writes'], output['s']['status']
    with ThreadPoolExecutor(max_workers=3) as threads:
        for row in threads.map(run, ['lost', 'wrong', 'stop', 'takeover', 'change']):
            print(*row)

    assert len(request('inbox', {}, key)['cases']) == 1
    demo = request('demo', {})['key']
    cases = request('inbox', {}, demo)['cases']
    assert len(cases) == 18
    print('Independent workspace OK (18 cases).')
