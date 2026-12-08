# @r10c/testing-service

What every service's `mock` e2e profile wires the same way: a token service
that verifies the e2e key, the fleet's real grant table and crossing policy,
the configuration a service would fetch from config-service, and an in-memory
bus, outbox dial and idempotency store. A suite's own `mock-service.ts` keeps
only its stores, its seeds and the dials that are its slice's.

`makeFleetPolicyDecision` is the real grant table, never a stub: replacing it
would make every authorization assertion in a suite vacuous.
