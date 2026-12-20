# Security Specification & Payload-First TDD

## 1. Data Invariants
1. **App Ownership**: An `apps/{appId}` document can only be created when `publisherId == request.auth.uid`, `downloads == 0`, `ratingSum == 0`, `ratingCount == 0`, and `createdAt == request.time`.
2. **Immutable Package Identity**: Once published, `id`, `packageName`, `publisherId`, and `createdAt` cannot be modified.
3. **Atomic Rating Sync**: Creating, updating, or deleting a review at `apps/{appId}/reviews/{userId}` MUST atomically adjust `ratingSum` and `ratingCount` on `apps/{appId}` in the same transaction/batch, verified by `existsAfter`/`getAfter`.
4. **One Review Per User**: `reviewId` MUST equal `request.auth.uid`, preventing duplicate rating manipulation.
5. **Developer Reply Isolation**: Only the `publisherId` of the parent `apps/{appId}` can update `developerReply` on a review, and cannot alter the reviewer's `rating` or `comment`.
6. **PII & Library Isolation**: `users/{userId}` and `users/{userId}/library/{appId}` have zero public read/list access and are strictly locked to `request.auth.uid == userId`.
7. **Temporal & Volumetric Integrity**: All timestamps must equal `request.time`; all strings and bounded arrays enforce strict `.size()` limits; document IDs match `^[a-zA-Z0-9_\-]+$`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Identity Spoofing on App Create**: `publisherId` set to another UID (`"other_user_123"`). -> `PERMISSION_DENIED`
2. **Counter Tampering on App Create**: Creating an app with pre-inflated `downloads: 50000` or `ratingSum: 500`. -> `PERMISSION_DENIED`
3. **Shadow Field Injection on App Create**: Adding unexpected `"isFeatured": true` or `"verified": true` key. -> `PERMISSION_DENIED`
4. **ID Poisoning**: Creating `/apps/invalid..id` or a 1.5KB document ID. -> `PERMISSION_DENIED`
5. **Package Rename / Ownership Hijack on Update**: Modifying `packageName` or `publisherId` on an existing app. -> `PERMISSION_DENIED`
6. **Non-Owner Metadata Edit**: A user other than `publisherId` attempting to edit `description` or `apkFileId`. -> `PERMISSION_DENIED`
7. **Download Inflation**: Updating `downloads` by `+100` instead of `+1` in a single write. -> `PERMISSION_DENIED`
8. **Out-of-Sync Rating Manipulation**: Updating `ratingSum`/`ratingCount` directly on `/apps/{appId}` without a matching atomic write to `/apps/{appId}/reviews/{uid}`. -> `PERMISSION_DENIED`
9. **Multi-Review Spam**: Creating a review at `/apps/{appId}/reviews/fake_doc_id` where `reviewId != request.auth.uid`. -> `PERMISSION_DENIED`
10. **Rating Out of Range**: Submitting a review with `rating: 10` or `rating: 0`. -> `PERMISSION_DENIED`
11. **Reviewer Hijacking Developer Reply**: Reviewer attempting to set `developerReply` during review creation or update. -> `PERMISSION_DENIED`
12. **User Library / Profile Enumeration**: Listing `/users` or reading `/users/otherUid/library/app1`. -> `PERMISSION_DENIED`
