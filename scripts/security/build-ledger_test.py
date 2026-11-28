import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]

class LedgerHistoryTest(unittest.TestCase):
    def test_all_native_identities_survive_without_duplicates(self):
        v7 = ROOT / 'docs/security-v7'
        snapshots = [json.loads(p.read_text()) for p in (v7 / 'scan-history').glob('*.json')]
        snapshots.append(json.loads((v7 / 'scan-latest.json').read_text()))
        expected = {f['internal_id'] for s in snapshots for f in s['agent_security_v2']['findings']}
        ledger = json.loads((ROOT / 'supabase/functions/security-remediate/ledger.json').read_text())
        native = [i['nativeId'] for i in ledger['items'] if i['kind'] == 'native']
        self.assertEqual(set(native), expected)
        self.assertEqual(len(native), len(set(native)))
        self.assertGreater(len(expected), 0)

if __name__ == '__main__':
    unittest.main()