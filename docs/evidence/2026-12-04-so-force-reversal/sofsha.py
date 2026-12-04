"""Canonical ACC sha for reverse_opname_line_force (must equal public.opname_force_doc_sha in the migration).
doc_sha  = sha256('so-force-v1|<result_id>\n' + '\n'.join('<item_id>|<cls>|<selisih>|<stock_after>|<value>' sorted by item_id as text))
numbers  = Decimal normalised without exponent or trailing zeros (PostgreSQL trim_scale(x)::text); -0 -> 0.
plan_sha = sha256('so-force-plan-v1\n' + '\n'.join('<no_hasil>|<doc_sha>' sorted by no_hasil))  (the sentence Andri ACCs carries the first 16 hex)."""
import hashlib
from decimal import Decimal


def num(x):
    d = Decimal(str(x)) if not isinstance(x, Decimal) else x
    if d == 0:
        return '0'
    s = format(d.normalize(), 'f')
    return s


def doc_sha(result_id, lines):
    rows = sorted(lines, key=lambda l: str(l['item_id']))
    body = '\n'.join('%s|%s|%s|%s|%s' % (l['item_id'], l['cls'], num(l['selisih']), num(l['stock_after']), num(l['value'])) for l in rows)
    return hashlib.sha256(('so-force-v1|%s\n%s' % (result_id, body)).encode('utf-8')).hexdigest()


def plan_sha(docs):
    """docs: {no_hasil: doc_sha}"""
    body = '\n'.join('%s|%s' % (k, docs[k]) for k in sorted(docs))
    return hashlib.sha256(('so-force-plan-v1\n' + body).encode('utf-8')).hexdigest()


if __name__ == '__main__':
    rid = '11111111-2222-4333-8444-555555555555'
    lines = [dict(item_id='aaaaaaaa-0000-4000-8000-000000000002', cls='b', selisih=Decimal('-3.50'), stock_after=Decimal('-4'), value=Decimal('1234.50')),
             dict(item_id='aaaaaaaa-0000-4000-8000-000000000001', cls='a', selisih=Decimal('5'), stock_after=Decimal('0.000'), value=Decimal('500.00'))]
    print(doc_sha(rid, lines))
