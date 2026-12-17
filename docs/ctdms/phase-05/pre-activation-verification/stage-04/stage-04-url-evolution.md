# Stage 04 · Controlled catalog URL widening

B04 defines a forward-only class B input. This policy opens no database connection.
It leaves the B01 generic runner inspection-only and the B02 runtime profiles unchanged.
Neither the new artifact nor its policy lives under the migration discovery directory.

## Source and scope

[The SQL](../../../../../backend/database/stage04/catalog_url_text_v1.sql) changes only
six columns in four ordered statements. [The offline policy](../../../../../backend/database/stage04/urlEvolution.js)
pins the raw bytes before interpretation. One version, `catalog_url_text_v1.sql`, has two
reviewed checkout representations. Record the actual hash and reject any other bytes.

| Representation | SHA-256 |
| --- | --- |
| Git LF | `1c1ab148dee1ba7a6e336a3dfb18bc92b81920d896765d723b34e5657c6ff059` |
| Windows CRLF | `a479a5104a2c5533e7f1682647585a2b6c4ad5d48b0661f5a4914e15bd1f5171` |

Migration 001 defines each column as nullable `VARCHAR(500)` with an implicit NULL
default. Each inherits `utf8mb4` and `utf8mb4_unicode_ci` on InnoDB. Migration 005
inserts other columns before some URLs. The positions below include those additions.
The two length columns come from the previous read-only audit and describe historical
observations only. Use synthetic data in the disposable environment.

| Column | Ordinal after 009 | Historical maximum characters | Historical values over 500 |
| --- | --- | --- | --- |
| `states.image_url` | 9 | 270 | 0 |
| `states.hero_image_url` | 10 | 308 | 0 |
| `districts.image_url` | 11 | 938 | 21 |
| `districts.hero_image_url` | 12 | 622 | 3 |
| `tourist_places.image_url` | 20 | 571 | 1 |
| `collection_items.image_url` | 8 | 574 | 5 |

Each MODIFY preserves the name, ordinal, NULL semantics, character set and collation.
The new type is ordinary `TEXT` with a 65,535-byte limit. All historical 500-character
utf8mb4 strings fit. Existing indexes and foreign keys do not depend on the six
columns. Keep map URLs, button URLs and `accommodations.image_url` unchanged. No
application code, URL content, API, index or relationship changes are part of this step.

## Single disposable target

Use `explore_india_phase5_test` on the B03 **disposable** instance for the whole
sequence. This preserves 011's exact schema check and a single genuine installation
history. The schema name alone never authorizes access. Keep the original B01 preview
and B02 application profiles on their existing targets. Leave the historical test
environment disabled. Never use port 3306.

The dedicated migration path must restrict every physical connection to the B03
loopback endpoint `127.0.0.1:13306`, approved server UUID, canonical initialized
data directory and explicit account and schema. Check the B03 configuration and
CA and leaf PEM file pins from protected evidence. Require CA validation, certificate
identity for the endpoint and the exact pinned peer certificate before credentials.
A failed endpoint check stops execution. Do not substitute a different host or
certificate. Check process, listener, negotiated TLS, login and authenticated account,
schema, UUID, directory, port and strict UTC session on the connection performing
the work. Repeat identity checks before mutations and after any reconnect. Require
foreign key and unique checks. Do not use application pools or environment files.

The existing four restricted grants cover only the primary disposable schema.
Require separate, temporary least privileges on the exact compatibility schema,
with escaped schema wildcards for schema grants. Reserve bootstrap for administration,
`stage04_migrator` for controlled migration work and `stage04_verify` for independent
read verification. Keep fixture writes separate. Record actual, proposed and final
grants, verify denials and revoke temporary grants. No change to privileges is
authorized by this document alone.

## Exact dependency chain

Use the versions below in ascending `schema_migrations.id` order. The unique
`version VARCHAR(100)` column holds exact filenames. Compare the returned strings
byte-for-byte in the client. Timestamps can tie and filename sorting would misorder
the evolution. Migration 001 creates the history table itself.

| Position | Required version | Completion rule |
| --- | --- | --- |
| 1 | `001_initial_schema.sql` | Empty target before first DDL |
| 2 | `002_centralized_image_system.sql` | Exact prefix through 001 |
| 3 | `003_ai_enhanced_cims.sql` | Exact prefix through 002 |
| 4 | `004_cims_phase5_ai_generation.sql` | Exact prefix through 003 |
| 5 | `005_purulia_pilot_enrichment.sql` | Exact prefix through 004 |
| 6 | `006_ctdms_cims_lookup_indexes.sql` | Exact prefix through 005 |
| 7 | `007_ctdms_district_listing_indexes.sql` | Exact prefix through 006 |
| 8 | `008_ctdms_redundant_index_cleanup.sql` | Exact prefix through 007 |
| 9 | `009_ctdms_admin_fk_integrity.sql` | Exact prefix through 008 |
| 10 | `catalog_url_text_v1.sql` | Exact prefix through 009, verified widening |
| 11 | `010_ctdms_cache_invalidation_outbox.sql` | Verified evolution, no conflicting objects |
| 12 | `011_ctdms_consumer_retention.sql` | Controlled installer only, verified 010 |

This table defines the required order. Verify the complete
schema after each step before recording the version. Preserve B01's fixed hashes and
only its reviewed removal of the leading `USE explore_india;` in 002–004.
010 stays class C and requires the exact first ten versions and the compatible shape.
The current 011 installer sorts by version and rejects the evolution. B08 must use
the exact first eleven versions for absent or partial 011, or all twelve for recorded
011, under the existing named lock. Preserve all schema, session, prefix, structural
and state checks. Reject duplicates, aliases, missing steps, arbitrary numeric
prefixes and extra versions. Keep 011 disabled until compatibility is verified.

## Preconditions and postconditions

1. Quiesce writers. Verify the full 009 baseline including all indexes, generated
   columns, constraints and dependencies with complete metadata visibility. Reject
   unexpected references, triggers or drift. Verify the recovery checkpoint.
2. Read the six selected rows of `INFORMATION_SCHEMA.COLUMNS` scoped to the verified
   database. The policy checks exact type, ordinal, nullability, default, charset,
   collation, key, generation, extra attributes and comments. Reject mixtures and
   unknown shapes. Only the exact historical shape and nine-version prefix can widen.
3. When all six are already compatible, skip DDL. A compatible unrecorded schema
   is an observation only. Preserve it, investigate provenance and block 010.
   A future live review may document pre-existing compatibility separately. Never
   invent an ALTER, insert a synthetic version or authorize a live connection.
4. Before DDL, fingerprint row identities and values, distinguishing NULL from empty
   strings. Include byte and character lengths and exact binary URL hashes. Test
   strict rejection at 501 characters for every historical column. Preserve parent
   and child fixtures. Execute each approved ALTER separately and capture warnings.
5. Recheck the full inventory and definitions. Allow only the six type and derived
   capacity changes. Compare per-row bytes, counts, indexes, foreign keys, defaults
   and other attributes. Verify Unicode, query strings, percent encoding, 499, 500,
   501, historical maxima and longer synthetic round trips. Stop on truncation,
   warnings, data drift or an unexpected definition. Record the version exactly once
   only after verified completion and re-read the ordered history.

## Recovery boundary

Keep ACL-restricted checkpoints outside Git before each mutation group, including
a fresh pre-ALTER snapshot after inserting the short fixtures. Capture the repository
and SQL hashes, physical identity, complete DDL, ordered history, counts, synthetic
data and fingerprints, grants, last completed operation and next operation. Hash
the artifact. Restore to an independently authorized, empty disposable recovery
schema and compare metadata, ordered history, counts and synthetic bytes before
relying on it. Never restore over the canonical schema automatically.

Each ALTER may commit independently. Persist before and after each statement.
On a failure or uncertain outcome, preserve actual state, reconnect through the
identity gate and reconcile all four tables, evidence and history. A missing row
cannot prove DDL did not execute. Stop on a partial or unknown outcome. Do not
replay blindly or drop objects. Prefer reviewed forward correction. No reverse
ALTER is provided or permitted. Restoring an earlier snapshot alone loses later
writes, including newly accepted long URLs. Preserve and reconcile those writes
separately before any recovery decision.

[Offline tests](../../../../../backend/tests/unit/stage04UrlEvolution.test.js)
cover the policy. Native preservation, restore and structural evidence require
separate gates. The [foundation contract](stage-04-foundation-contract.md),
[acceptance matrix](stage-04-requirements-and-acceptance.md) and
[operations runbook](outbox-recovery-and-operations-runbook.md) remain in force.
