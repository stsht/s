import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyClientListStatus,
  buildSortedCrmClients,
  getEventDatesByClient,
  computeClientActionFlags,
  buildClientActionFlagsByRowId,
  filterCrmEntriesByQuickFilter,
  countClientQuickFilters,
} from './databasePageDerivations.js';

const today = '2026-11-27';

function settledGroup(eventDate = today) {
  return {
    eventDate,
    delivery: { id: 'delivery-1', delivery_done: true, type: 'client' },
    deliveries: [{ id: 'delivery-1', delivery_done: true, type: 'client' }],
    invoice: { id: 'invoice-1', status: 'paid', payment_proofs: [{ id: 'proof-1', status: 'confirmed', image_url: 'proof.jpg' }] },
  };
}

test('same-day event moves to neutral past bucket when delivery, payment and proofs are complete', () => {
  const result = applyClientListStatus({
    classification: { bucket: 'upcoming', tone: 'soon', sortKey: today, representativeDate: today },
    groups: [settledGroup()],
    todayIso: today,
  });
  assert.equal(result.bucket, 'past');
  assert.equal(result.tone, '');
});

test('same-day event remains upcoming when delivery is not complete', () => {
  const group = settledGroup();
  group.delivery.delivery_done = false;
  group.deliveries[0].delivery_done = false;
  const result = applyClientListStatus({
    classification: { bucket: 'upcoming', tone: 'soon', sortKey: today, representativeDate: today },
    groups: [group],
    todayIso: today,
  });
  assert.equal(result.bucket, 'upcoming');
  assert.equal(result.tone, 'soon');
});

test('same-day event remains upcoming when a payment proof is pending', () => {
  const group = settledGroup();
  group.invoice.payment_proofs[0].status = 'pending';
  const result = applyClientListStatus({
    classification: { bucket: 'upcoming', tone: 'soon', sortKey: today, representativeDate: today },
    groups: [group],
    todayIso: today,
  });
  assert.equal(result.bucket, 'upcoming');
});

test('same-day completed event stays upcoming when the client has a future event', () => {
  const result = applyClientListStatus({
    classification: { bucket: 'upcoming', tone: 'soon', sortKey: today, representativeDate: today },
    groups: [settledGroup(today), settledGroup('2026-12-05')],
    todayIso: today,
  });
  assert.equal(result.bucket, 'upcoming');
});

test('buildSortedCrmClients loads settlement groups for clients whose nearest event is today', () => {
  const clients = [{ id: 'client-1', name: 'Alya', invoice_count: 1, delivery_count: 1 }];
  const invoices = [{
    id: 'invoice-1', client_id: 'client-1', client_name: 'Alya', event_key: 'booking-1',
    event_date: today, status: 'paid',
    payment_proofs: [{ id: 'proof-1', status: 'confirmed', image_url: 'proof.jpg' }],
  }];
  const deliveriesAll = [{
    id: 'delivery-1', client_id: 'client-1', client_name: 'Alya', event_key: 'booking-1',
    event_date: today, delivery_done: true, type: 'client',
  }];
  const result = buildSortedCrmClients({
    crmClients: clients,
    eventDatesByClient: () => [today],
    invoices,
    deliveriesAll,
    todayIso: today,
  });
  assert.equal(result[0].bucket, 'past');
  assert.equal(result[0].tone, '');
});

test('getEventDatesByClient extracts multi-session dates so upcoming Session 2 prevents falling into past', () => {
  const client = { id: 'client-ms', name: 'Budi' };
  const invoices = [{
    id: 'inv-ms',
    client_id: 'client-ms',
    client_name: 'Budi',
    event_date: '2026-11-10',
    status: 'deposit',
    invoice_data: {
      sessions: [
        { id: 's1', date: '2026-11-10', status: 'active' },
        { id: 's2', date: '2026-12-12', status: 'active' },
        { id: 's3', date: '2026-12-20', status: 'cancelled' },
      ],
    },
  }];
  const dates = getEventDatesByClient(client, invoices, []);
  assert.deepEqual(dates, ['2026-11-10', '2026-11-10', '2026-12-12']);
  const sorted = buildSortedCrmClients({
    crmClients: [client],
    eventDatesByClient: (c) => getEventDatesByClient(c, invoices, []),
    invoices,
    deliveriesAll: [],
    todayIso: today,
  });
  assert.equal(sorted[0].bucket, 'upcoming');
  assert.equal(sorted[0].representativeDate, '2026-12-12');
});

test('getEventDatesByClient isolates clients with identical names when both have distinct client_ids', () => {
  const clientA = { id: 'client-a', name: 'Rina' };
  const invoices = [
    { id: 'inv-a', client_id: 'client-a', client_name: 'Rina', event_date: '2026-11-01' },
    { id: 'inv-b', client_id: 'client-b', client_name: 'Rina', event_date: '2026-12-15' },
  ];
  assert.deepEqual(getEventDatesByClient(clientA, invoices, []), ['2026-11-01']);
});

test('quick filter helpers classify unpaid, pending-proof, needs-delivery, and print-submitted clients', () => {
  const c1 = { id: 'c1', name: 'Citra' };
  const c2 = { id: 'c2', name: 'Dina' };
  const invoices = [
    {
      id: 'i1', client_id: 'c1', client_name: 'Citra', status: 'deposit',
      payment_proofs: [{ id: 'p1', status: 'pending', image_url: 'proof.jpg' }],
    },
    { id: 'i2', client_id: 'c2', client_name: 'Dina', status: 'paid' },
  ];
  const deliveries = [
    { id: 'd1', client_id: 'c1', client_name: 'Citra', type: 'client', delivery_done: false },
    { id: 'd2', client_id: 'c2', client_name: 'Dina', type: 'client', delivery_done: true, print_submitted_at: '2026-11-26T10:00:00Z' },
  ];
  const sorted = [
    { client: c1, bucket: 'upcoming' },
    { client: c2, bucket: 'past' },
  ];
  const flags = buildClientActionFlagsByRowId({ sortedCrmClients: sorted, invoices, deliveriesAll: deliveries });
  assert.equal(computeClientActionFlags(c1, invoices, deliveries, 'upcoming').pendingProof, true);
  assert.deepEqual(countClientQuickFilters(sorted, flags), {
    all: 2,
    upcoming: 1,
    unpaid: 1,
    'pending-proof': 1,
    'needs-delivery': 1,
    'print-submitted': 1,
  });
  assert.deepEqual(filterCrmEntriesByQuickFilter(sorted, 'unpaid', flags).map((e) => e.client.id), ['c1']);
  assert.deepEqual(filterCrmEntriesByQuickFilter(sorted, 'print-submitted', flags).map((e) => e.client.id), ['c2']);
});
