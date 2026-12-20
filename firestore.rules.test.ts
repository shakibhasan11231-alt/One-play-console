/**
 * Security rules specification test cases for OpenPlay Firestore rules.
 * Mirrors the "Dirty Dozen" adversarial payloads defined in security_spec.md.
 */

export const DIRTY_DOZEN_CASES = [
  {
    name: '1. Identity Spoofing on App Create',
    path: 'apps/com_example_spoof',
    operation: 'create',
    payload: { publisherId: 'other_user_123' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '2. Counter Tampering on App Create',
    path: 'apps/com_example_tamper',
    operation: 'create',
    payload: { downloads: 50000, ratingSum: 500, ratingCount: 100 },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '3. Shadow Field Injection on App Create',
    path: 'apps/com_example_shadow',
    operation: 'create',
    payload: { isFeatured: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '4. ID Poisoning',
    path: 'apps/invalid..id',
    operation: 'create',
    payload: { id: 'invalid..id' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '5. Package Rename / Ownership Hijack on Update',
    path: 'apps/com_example_real',
    operation: 'update',
    payload: { packageName: 'com.hijacked.app', publisherId: 'attacker' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '6. Non-Owner Metadata Edit',
    path: 'apps/com_example_real',
    operation: 'update',
    payload: { description: 'Defaced by non-owner' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '7. Download Inflation',
    path: 'apps/com_example_real',
    operation: 'update',
    payload: { downloads: 100 },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '8. Out-of-Sync Rating Manipulation',
    path: 'apps/com_example_real',
    operation: 'update',
    payload: { ratingSum: 5, ratingCount: 1 },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '9. Multi-Review Spam',
    path: 'apps/com_example_real/reviews/fake_review_id',
    operation: 'create',
    payload: { userId: 'fake_review_id', rating: 5 },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '10. Rating Out of Range',
    path: 'apps/com_example_real/reviews/user_1',
    operation: 'create',
    payload: { rating: 10 },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '11. Reviewer Hijacking Developer Reply',
    path: 'apps/com_example_real/reviews/user_1',
    operation: 'create',
    payload: { developerReply: 'Official Verified Response' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '12. User Library Enumeration',
    path: 'users/other_user/library/com_example_real',
    operation: 'get',
    payload: null,
    expected: 'PERMISSION_DENIED',
  },
] as const;
