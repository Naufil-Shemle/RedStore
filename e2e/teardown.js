export default async function teardown() {
  try { await fetch('http://127.0.0.1:4175/__test/shutdown', { method: 'POST' }); }
  catch { /* The test server may already have stopped. */ }
}
