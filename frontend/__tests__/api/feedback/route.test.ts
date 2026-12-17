import { NextRequest } from 'next/server';
import nodemailer from 'nodemailer';
import { getAuthenticatedIdentity } from '@/api/auth/getAuthenticatedIdentity.server';
import { adminDb } from '@/config/firebaseAdminConfig';
import {
    consumeSlidingWindowRateLimit,
    FEEDBACK_RATE_LIMIT_MAX_SUBMISSIONS,
} from '@/services/rateLimit.server';
import {
    getUtf8ByteLength,
    MAX_FEEDBACK_IMAGE_BYTES,
    MAX_FEEDBACK_PAYLOAD_BYTES,
    MAX_FEEDBACK_TEXT_BYTES,
} from '@/utils/feedbackPayload';

// Polyfill Response.json if it doesn't exist in the environment
if (typeof Response.json !== 'function') {
    (Response as any).json = (data: any, init?: ResponseInit) => {
        const res = new Response(JSON.stringify(data), init);
        res.headers.set('Content-Type', 'application/json');
        return res;
    };
}

// Mock dependencies
jest.mock('nodemailer');
const mockAdd = jest.fn().mockResolvedValue({ id: 'new-feedback-id' });
// Feedback named by the device lives in this map, as Firestore would keep it.
const mockNamedDocs = new Map<string, Record<string, unknown>>();
// Two sends of one feedback that both read before either stored it.
let mockGetSeesNothing = false;
const alreadyExists = () => Object.assign(new Error('6 ALREADY_EXISTS: Document already exists'), { code: 6 });
const mockCreate = jest.fn(async (id: string, data: Record<string, unknown>) => {
    if (mockNamedDocs.has(id)) throw alreadyExists();
    mockNamedDocs.set(id, data);
});
const mockUpdate = jest.fn(async (id: string, patch: Record<string, unknown>) => {
    mockNamedDocs.set(id, { ...mockNamedDocs.get(id), ...patch });
});
// A feedback named by the device is created under that name; an unnamed one (an older app) gets the
// database's name — `mockAdd` stands for that creation, as it did when the route used `add`.
const mockDoc = jest.fn((id?: string) => id
    ? {
        id,
        get: async () => (mockGetSeesNothing ? { exists: false, data: () => undefined } : { exists: mockNamedDocs.has(id), data: () => mockNamedDocs.get(id) }),
        create: (data: Record<string, unknown>) => mockCreate(id, data),
        update: (patch: Record<string, unknown>) => mockUpdate(id, patch),
    }
    : { id: 'new-feedback-id', create: (...args: unknown[]) => mockAdd(...args) });
const mockExpiredGet = jest.fn().mockResolvedValue({ empty: true, size: 0, docs: [] });
const mockWhere = jest.fn(() => ({ limit: () => ({ get: () => mockExpiredGet() }) }));
const mockBatchDelete = jest.fn();
const mockBatchCommit = jest.fn().mockResolvedValue(undefined);
jest.mock('@/config/firebaseAdminConfig', () => ({
    adminDb: {
        collection: jest.fn().mockReturnValue({
            add: (...args: any[]) => mockAdd(...args),
            doc: (id?: string) => mockDoc(id),
            where: (...args: unknown[]) => (mockWhere as (...a: unknown[]) => unknown)(...args),
        }),
        batch: () => ({ delete: (...args: unknown[]) => mockBatchDelete(...args), commit: () => mockBatchCommit() }),
    },
}));
jest.mock('@/api/auth/getAuthenticatedIdentity.server', () => ({
    getAuthenticatedIdentity: jest.fn(),
}));
jest.mock('@/services/rateLimit.server', () => ({
    consumeSlidingWindowRateLimit: jest.fn(),
    FEEDBACK_RATE_LIMIT_MAX_SUBMISSIONS: 20,
    FEEDBACK_RATE_LIMIT_WINDOW_MS: 60 * 60 * 1000,
}));
const mockGetIdentity = getAuthenticatedIdentity as jest.Mock;
const mockConsumeRateLimit = consumeSlidingWindowRateLimit as jest.Mock;

describe('api/feedback/route', () => {
    let POST: any;
    let mockSendMail: jest.Mock;
    let mockTransporter: any;

    beforeAll(async () => {
        // Set environment variables BEFORE importing the route
        process.env.EMAIL_USER = 'test@example.com';
        process.env.EMAIL_PASSWORD = 'password';
        process.env.OWNER_EMAIL = 'owner@example.com';

        // Use dynamic import after setting env vars
        const route = await import('@/api/feedback/route');
        POST = route.POST;
    });

    beforeEach(() => {
        jest.clearAllMocks();
        mockAdd.mockReset().mockResolvedValue({ id: 'new-feedback-id' });
        mockNamedDocs.clear();
        mockGetSeesNothing = false;
        mockCreate.mockClear();
        mockUpdate.mockClear();
        mockDoc.mockClear();
        mockExpiredGet.mockReset().mockResolvedValue({ empty: true, size: 0, docs: [] });
        mockWhere.mockClear();
        mockBatchDelete.mockClear();
        mockBatchCommit.mockClear();
        mockGetIdentity.mockResolvedValue({
            uid: 'auth-user-1',
            email: 'verified@example.com',
            emailVerified: true,
        });
        mockConsumeRateLimit.mockResolvedValue({ allowed: true, remaining: 19 });

        // Setup nodemailer mock
        mockSendMail = jest.fn().mockResolvedValue({ messageId: 'msg-id', response: '250 OK' });
        mockTransporter = {
            sendMail: mockSendMail,
        };
        (nodemailer.createTransport as jest.Mock).mockReturnValue(mockTransporter);
    });

    /*
     * A feedback waits on the device until the server is reachable and is delivered from there; a lost
     * answer makes the device send it again. The same feedback is stored and emailed once.
     */
    describe('delivery from the device queue', () => {
        const request = (body: Record<string, unknown>) => new NextRequest('http://localhost/api/feedback', {
            method: 'POST', body: JSON.stringify(body), headers: { 'user-agent': 'test-agent' },
        });
        const queued = { feedbackText: 'Said once', feedbackType: 'bug', images: [], userId: 'auth-user-1', feedbackId: 'feedback-0123456789' };

        test('stores and emails a feedback sent twice with the same id only once, and spends one submission', async () => {
            const first = await POST(request(queued));
            const second = await POST(request(queued));
            expect(first.status).toBe(200);
            expect(await first.json()).toMatchObject({ success: true, id: 'feedback-0123456789' });
            expect(second.status).toBe(200);
            expect(await second.json()).toMatchObject({ success: true, id: 'feedback-0123456789', duplicate: true });
            expect(mockCreate).toHaveBeenCalledTimes(1);
            expect(mockNamedDocs.get('feedback-0123456789')).toMatchObject({ text: 'Said once', userId: 'auth-user-1', emailed: true });
            expect(mockAdd).not.toHaveBeenCalled();
            expect(mockSendMail).toHaveBeenCalledTimes(1);
            expect(mockConsumeRateLimit).toHaveBeenCalledTimes(1);
        });

        // Codex review 2026-12-17: with owner mail not configured nothing leaves, so a named feedback must stay on
        // the device — its screenshots travel only by mail — instead of being answered as delivered.
        test('keeps a named feedback waiting on the device while owner mail is not configured', async () => {
            // The route reads OWNER_EMAIL once, when it loads: load a copy of it without one.
            const saved = process.env.OWNER_EMAIL;
            delete process.env.OWNER_EMAIL;
            let unconfiguredPOST: typeof POST;
            jest.isolateModules(() => {
                // eslint-disable-next-line @typescript-eslint/no-require-imports
                unconfiguredPOST = require('@/api/feedback/route').POST;
            });
            process.env.OWNER_EMAIL = saved;
            const answer = await unconfiguredPOST(request({ ...queued, images: ['data:image/png;base64,aW1nMQ=='] }));
            expect(answer.status).toBe(503);
            expect(await answer.json()).toMatchObject({ code: 'email-pending', id: 'feedback-0123456789' });
            expect(mockSendMail).not.toHaveBeenCalled();
            expect(mockNamedDocs.get('feedback-0123456789')).toMatchObject({ emailed: false });
        });

        // Codex review 2026-11-17: the document stored is not proof the letter left. The letter and its
        // screenshots travel only by mail; a send repeated after the first one died before mailing
        // must send the letter, not answer «already done».
        test('sends the letter on a repeat when the first send stored the feedback but never mailed it', async () => {
            mockCreate.mockImplementationOnce(async (id: string, data: Record<string, unknown>) => {
                mockNamedDocs.set(id, data);
                throw Object.assign(new Error('14 UNAVAILABLE: commit answer lost'), { code: 14 });
            });
            const first = await POST(request({ ...queued, images: ['data:image/png;base64,aW1nMQ=='] }));
            expect(first.status).toBeGreaterThanOrEqual(500);
            expect(mockSendMail).not.toHaveBeenCalled();
            const second = await POST(request({ ...queued, images: ['data:image/png;base64,aW1nMQ=='] }));
            expect(second.status).toBe(200);
            expect(mockSendMail).toHaveBeenCalledTimes(1);
            expect(mockSendMail.mock.calls[0][0].attachments.length).toBeGreaterThan(0);
            expect(mockNamedDocs.get('feedback-0123456789')).toMatchObject({ emailed: true });
            const third = await POST(request(queued));
            expect(third.status).toBe(200);
            expect(mockSendMail).toHaveBeenCalledTimes(1);
        });

        test('keeps the feedback on the device while the letter cannot be sent, and sends it on the repeat', async () => {
            mockSendMail.mockRejectedValueOnce(new Error('SMTP down'));
            const first = await POST(request(queued));
            expect(first.status).toBe(503);
            expect(first.headers.get('Retry-After')).toBeNull();
            const second = await POST(request(queued));
            expect(second.status).toBe(200);
            expect(mockSendMail).toHaveBeenCalledTimes(2);
            expect(mockCreate).toHaveBeenCalledTimes(1);
            expect(mockNamedDocs.get('feedback-0123456789')).toMatchObject({ emailed: true });
        });

        // Codex review round 2, 2026-11-17: two tabs sent one feedback at once; the second heard «already
        // stored» and dropped the device copy while the first one's letter failed.
        test('keeps the feedback on the device when another send stored it a moment ago and its letter is not confirmed', async () => {
            mockNamedDocs.set('feedback-0123456789', { userId: 'auth-user-1', emailed: false });
            mockGetSeesNothing = true;
            const late = await POST(request(queued));
            expect(late.status).toBe(503);
            expect(mockSendMail).not.toHaveBeenCalled();
        });

        // Codex review 2026-11-17: a queue drained after a sign-in to another account must not send the
        // first account's words under the second one's name.
        test('refuses a named feedback sent by another account than the one that wrote it', async () => {
            const response = await POST(request({ ...queued, userId: 'someone-else' }));
            expect(response.status).toBe(409);
            expect(await response.json()).toMatchObject({ code: 'owner-mismatch' });
            expect(mockCreate).not.toHaveBeenCalled();
            expect(mockSendMail).not.toHaveBeenCalled();
            mockNamedDocs.set('feedback-0123456789', { userId: 'someone-else', emailed: false });
            const taken = await POST(request({ ...queued, userId: 'auth-user-1' }));
            expect(taken.status).toBe(409);
            expect(mockSendMail).not.toHaveBeenCalled();
        });

        test('refuses an id that cannot name a document', async () => {
            for (const feedbackId of ['a/b-0123456789', 'short', 42, '']) {
                const response = await POST(request({ ...queued, feedbackId }));
                expect(response.status).toBe(400);
            }
            expect(mockCreate).not.toHaveBeenCalled();
            expect(mockAdd).not.toHaveBeenCalled();
        });
    });

    test('POST stores feedback and sends email (TRIZ+IFR validation)', async () => {
        const images = ['data:image/png;base64,aW1nMQ==', 'data:image/png;base64,aW1nMg=='];
        const body = {
            feedbackText: 'Test feedback message',
            feedbackType: 'bug',
            images,
            userId: 'user-123',
        };

        const request = new NextRequest('http://localhost/api/feedback', {
            method: 'POST',
            body: JSON.stringify(body),
            headers: {
                'user-agent': 'test-agent',
            },
        });

        const response = await POST(request);
        const data = await response.json();

        expect(response.status).toBe(200);
        expect(data.success).toBe(true);
        expect(data.id).toBe('new-feedback-id');

        // 1. Verify Firestore storage (TRIZ+IFR: images stripped, imageCount added)
        expect(adminDb.collection).toHaveBeenCalledWith('feedback');
        const storedDoc = (mockAdd).mock.calls[0][0];

        expect(storedDoc.text).toBe('Test feedback message');
        expect(storedDoc.type).toBe('bug');
        expect(storedDoc.userId).toBe('auth-user-1'); // verified caller, not the body-supplied userId
        expect(storedDoc.userEmail).toBe('verified@example.com');
        expect(storedDoc.imageCount).toBe(2);
        expect(storedDoc.images).toBeUndefined(); // Base64 should NOT be in Firestore
        expect(storedDoc.userAgent).toBe('test-agent');

        // 2. Verify Email notification (Images included)
        expect(nodemailer.createTransport).toHaveBeenCalled();
        expect(mockSendMail).toHaveBeenCalled();
        const emailContent = mockSendMail.mock.calls[0][0];

        expect(emailContent.to).toBe('owner@example.com');
        expect(emailContent.replyTo).toBe('verified@example.com');
        expect(emailContent.html).toContain('Test feedback message');
        // Images should be sent as CID attachments, NOT inline data: URIs (Gmail blocks data: URIs)
        expect(emailContent.html).toContain('cid:attachment1@preacher');
        expect(emailContent.html).toContain('cid:attachment2@preacher');
        expect(emailContent.html).not.toContain('data:image/png;base64,aW1nMQ==');
        expect(emailContent.attachments).toHaveLength(2);
        expect(emailContent.attachments[0]).toMatchObject({ cid: 'attachment1@preacher', contentType: 'image/png' });
        expect(emailContent.attachments[1]).toMatchObject({ cid: 'attachment2@preacher', contentType: 'image/png' });
        expect(emailContent.text).toContain('Attachments: 2 image(s)');
    });

    test('POST handles minimal data', async () => {
        const request = new NextRequest('http://localhost/api/feedback', {
            method: 'POST',
            body: JSON.stringify({ feedbackText: 'Simple feedback' }),
        });

        const response = await POST(request);
        await response.json();

        expect(response.status).toBe(200);

        const storedDoc = (mockAdd).mock.calls[0][0];
        expect(storedDoc.text).toBe('Simple feedback');
        expect(storedDoc.type).toBe('other');
        expect(storedDoc.userId).toBe('auth-user-1'); // identity from token, never body/anonymous
        expect(storedDoc.imageCount).toBeUndefined();
    });

    test('POST returns 401 when the caller is not authenticated', async () => {
        mockGetIdentity.mockResolvedValueOnce(null);
        const request = new NextRequest('http://localhost/api/feedback', {
            method: 'POST',
            body: JSON.stringify({ feedbackText: 'x' }),
        });

        const response = await POST(request);
        expect(response.status).toBe(401);
        expect(mockConsumeRateLimit).not.toHaveBeenCalled();
        expect(mockAdd).not.toHaveBeenCalled();
    });

    test('POST returns 429 for the (N+1)th valid submission without storing or emailing it', async () => {
        let consumed = 0;
        mockConsumeRateLimit.mockImplementation(async () => {
            consumed += 1;
            return consumed <= FEEDBACK_RATE_LIMIT_MAX_SUBMISSIONS
                ? {
                    allowed: true,
                    remaining: FEEDBACK_RATE_LIMIT_MAX_SUBMISSIONS - consumed,
                }
                : { allowed: false, remaining: 0, retryAfterMs: 30_000 };
        });

        for (let requestNumber = 0; requestNumber < FEEDBACK_RATE_LIMIT_MAX_SUBMISSIONS; requestNumber += 1) {
            const allowedResponse = await POST(new NextRequest('http://localhost/api/feedback', {
                method: 'POST',
                body: JSON.stringify({ feedbackText: `Allowed ${requestNumber + 1}` }),
            }));
            expect(allowedResponse.status).toBe(200);
        }

        const rejectedResponse = await POST(new NextRequest('http://localhost/api/feedback', {
            method: 'POST',
            body: JSON.stringify({ feedbackText: 'One too many' }),
        }));
        const rejectedBody = await rejectedResponse.json();

        expect(rejectedResponse.status).toBe(429);
        expect(rejectedResponse.headers.get('retry-after')).toBe('30');
        expect(rejectedBody.error).toMatch(/too many feedback submissions/i);
        expect(mockConsumeRateLimit).toHaveBeenLastCalledWith({
            scope: 'feedback',
            key: 'auth-user-1',
            limit: FEEDBACK_RATE_LIMIT_MAX_SUBMISSIONS,
            windowMs: 60 * 60 * 1000,
        });
        expect(mockAdd).toHaveBeenCalledTimes(FEEDBACK_RATE_LIMIT_MAX_SUBMISSIONS);
        expect(mockSendMail).toHaveBeenCalledTimes(FEEDBACK_RATE_LIMIT_MAX_SUBMISSIONS);
    });

    test('POST returns 400 if feedback text is missing', async () => {
        const request = new NextRequest('http://localhost/api/feedback', {
            method: 'POST',
            body: JSON.stringify({ feedbackType: 'bug' }),
        });

        const response = await POST(request);
        const data = await response.json();

        expect(response.status).toBe(400);
        expect(data.error).toBe('Feedback text is required');
        expect(mockAdd).not.toHaveBeenCalled();
    });

    test('POST proceeds even if email sending fails', async () => {
        mockSendMail.mockRejectedValue(new Error('SMTP error'));

        const request = new NextRequest('http://localhost/api/feedback', {
            method: 'POST',
            body: JSON.stringify({ feedbackText: 'Feedback text' }),
        });

        const response = await POST(request);
        const data = await response.json();

        expect(response.status).toBe(200);
        expect(data.success).toBe(true);
        expect(mockAdd).toHaveBeenCalled(); // Still stored in DB
    });

    test('POST returns 500 if DB storage fails', async () => {
        mockAdd.mockRejectedValue(new Error('Firestore error'));

        const request = new NextRequest('http://localhost/api/feedback', {
            method: 'POST',
            body: JSON.stringify({ feedbackText: 'Feedback text' }),
        });

        const response = await POST(request);
        const data = await response.json();

        expect(response.status).toBe(500);
        expect(data.error).toBe('Failed to submit feedback');
    });

    test('POST escapes all displayed identity and message fields and converts newlines after escaping', async () => {
        mockGetIdentity.mockResolvedValueOnce({
            uid: 'custom<uid>',
            email: 'verified<tag>@example.com',
            emailVerified: true,
        });
        const request = new NextRequest('http://localhost/api/feedback', {
            method: 'POST',
            body: JSON.stringify({
                feedbackText: '<script>alert("message")</script>\nnext line',
                feedbackType: 'bug<script>alert("type")</script>',
            }),
        });

        const response = await POST(request);
        expect(response.status).toBe(200);

        const emailContent = mockSendMail.mock.calls[0][0];
        expect(emailContent.html).not.toContain('<script>');
        expect(emailContent.html).toContain('&lt;script&gt;alert(&quot;message&quot;)&lt;/script&gt;<br>next line');
        expect(emailContent.html).toContain('<strong>Type:</strong> other');
        expect(emailContent.html).toContain('custom&lt;uid&gt;');
        expect(emailContent.html).toContain('verified&lt;tag&gt;@example.com');
    });

    test('POST ignores a spoofed body email and uses the verified token email', async () => {
        const request = new NextRequest('http://localhost/api/feedback', {
            method: 'POST',
            body: JSON.stringify({
                feedbackText: 'Reply to the verified caller',
                userEmail: 'attacker@example.com',
            }),
        });

        const response = await POST(request);
        expect(response.status).toBe(200);

        const storedDoc = mockAdd.mock.calls[0][0];
        const emailContent = mockSendMail.mock.calls[0][0];
        expect(storedDoc.userEmail).toBe('verified@example.com');
        expect(emailContent.replyTo).toBe('verified@example.com');
        expect(emailContent.html).not.toContain('attacker@example.com');
    });

    test('POST preserves an unverified token email for storage and reply-to and annotates only its HTML display', async () => {
        mockGetIdentity.mockResolvedValueOnce({
            uid: 'auth-user-1',
            email: 'unverified@example.com',
            emailVerified: false,
        });
        const request = new NextRequest('http://localhost/api/feedback', {
            method: 'POST',
            body: JSON.stringify({ feedbackText: 'Reply to my account email' }),
        });

        const response = await POST(request);
        expect(response.status).toBe(200);
        const storedDoc = mockAdd.mock.calls[0][0];
        const emailContent = mockSendMail.mock.calls[0][0];
        expect(storedDoc.userEmail).toBe('unverified@example.com');
        expect(emailContent.replyTo).toBe('unverified@example.com');
        expect(emailContent.html).toContain('unverified@example.com (unverified)');
        expect(emailContent.text).toContain('User Email: unverified@example.com');
        expect(emailContent.text).not.toContain('(unverified)');
    });

    test('POST trims a token email even when it is unverified', async () => {
        mockGetIdentity.mockResolvedValueOnce({
            uid: 'auth-user-1',
            email: '  unverified@example.com  ',
            emailVerified: false,
        });
        const request = new NextRequest('http://localhost/api/feedback', {
            method: 'POST',
            body: JSON.stringify({ feedbackText: 'Trim my email' }),
        });

        const response = await POST(request);
        expect(response.status).toBe(200);
        expect(mockAdd.mock.calls[0][0].userEmail).toBe('unverified@example.com');
        expect(mockSendMail.mock.calls[0][0].replyTo).toBe('unverified@example.com');
    });

    test('POST falls back to Not provided only when the token has no email', async () => {
        mockGetIdentity.mockResolvedValueOnce({
            uid: 'auth-user-1',
            email: '   ',
            emailVerified: false,
        });
        const request = new NextRequest('http://localhost/api/feedback', {
            method: 'POST',
            body: JSON.stringify({ feedbackText: 'No account email' }),
        });

        const response = await POST(request);
        expect(response.status).toBe(200);
        expect(mockAdd.mock.calls[0][0].userEmail).toBe('Not provided');
        expect(mockSendMail.mock.calls[0][0].replyTo).toBeUndefined();
        expect(mockSendMail.mock.calls[0][0].html).toContain('User Email:</strong> Not provided');
    });

    test.each([
        ['unknown', 'feature-request'],
        ['oversized', 'x'.repeat(1_000)],
    ])('POST falls back to a short known type for an %s feedbackType', async (_label, feedbackType) => {
        const request = new NextRequest('http://localhost/api/feedback', {
            method: 'POST',
            body: JSON.stringify({ feedbackText: 'Type fallback', feedbackType }),
        });

        const response = await POST(request);
        expect(response.status).toBe(200);
        expect(mockAdd.mock.calls[0][0].type).toBe('other');
        expect(mockSendMail.mock.calls[0][0].subject).toBe(
            'New Feedback (other) from Preacher Helper'
        );
    });

    test.each([
        ['wrong MIME', 'data:image/svg+xml;base64,PHN2Zz4='],
        ['malformed base64', 'data:image/png;base64,%%%'],
    ])('POST rejects an invalid image data URL: %s', async (_label, image) => {
        const request = new NextRequest('http://localhost/api/feedback', {
            method: 'POST',
            body: JSON.stringify({ feedbackText: 'Invalid image', images: [image] }),
        });

        const response = await POST(request);
        expect(response.status).toBe(400);
        expect(mockAdd).not.toHaveBeenCalled();
        expect(mockSendMail).not.toHaveBeenCalled();
    });

    test('POST rejects a non-string image entry', async () => {
        const request = new NextRequest('http://localhost/api/feedback', {
            method: 'POST',
            body: JSON.stringify({ feedbackText: 'Invalid image', images: [42] }),
        });

        const response = await POST(request);
        expect(response.status).toBe(400);
        expect(mockAdd).not.toHaveBeenCalled();
    });

    test('POST rejects an oversized image using a production-reachable payload', async () => {
        /**
         * Built as characters, not via a 3 MB Buffer plus its base64 copy: this ran
         * on a 2-core build machine and the extra megabytes bought nothing. All-'A'
         * base64 has no padding, so the decoded size is length/4*3 — one character
         * group above the cap is enough to be oversized.
         */
        const oversizedBase64Length = (Math.floor(MAX_FEEDBACK_IMAGE_BYTES / 3) + 1) * 4;
        const image = `data:image/png;base64,${'A'.repeat(oversizedBase64Length)}`;
        const serializedBody = JSON.stringify({ feedbackText: 'Oversized image', images: [image] });
        expect(getUtf8ByteLength(serializedBody)).toBeLessThan(MAX_FEEDBACK_PAYLOAD_BYTES);

        const request = new NextRequest('http://localhost/api/feedback', {
            method: 'POST',
            body: serializedBody,
        });

        /**
         * The route answers 500 by swallowing whatever threw into `console.error`,
         * and the build runs with logs suppressed — so when this failed on Vercel
         * (413 expected, 500 received) while passing on every local run, the reason
         * was invisible. Capture it and put it in the assertion: a failure here must
         * say WHY, not just that the number differs.
         */
        const errors: unknown[] = [];
        const consoleErrorSpy = jest
            .spyOn(console, 'error')
            .mockImplementation((...args: unknown[]) => {
                errors.push(args.map((a) => (a instanceof Error ? `${a.name}: ${a.message}` : a)));
            });

        const response = await POST(request);
        consoleErrorSpy.mockRestore();

        expect({ status: response.status, errors }).toEqual({ status: 413, errors: [] });
        expect(mockAdd).not.toHaveBeenCalled();
    });

    test('POST rejects a serialized payload above the defensive server cap', async () => {
        const request = new NextRequest('http://localhost/api/feedback', {
            method: 'POST',
            body: JSON.stringify({ feedbackText: 'x'.repeat(MAX_FEEDBACK_PAYLOAD_BYTES) }),
        });

        const response = await POST(request);
        expect(response.status).toBe(413);
        expect(mockAdd).not.toHaveBeenCalled();
    });

    test('POST preserves an Admin SDK permission denial as a typed 403 refusal', async () => {
        mockAdd.mockRejectedValueOnce(
            Object.assign(new Error('Firestore permission denied'), { code: 7 })
        );
        const request = new NextRequest('http://localhost/api/feedback', {
            method: 'POST',
            body: JSON.stringify({ feedbackText: 'Exact refused feedback', feedbackType: 'bug' }),
        });

        const response = await POST(request);

        expect(response.status).toBe(403);
        await expect(response.json()).resolves.toMatchObject({
            code: 'permission-denied',
        });
    });

    test('POST rejects feedback text that would exceed Firestore document limits', async () => {
        const serializedBody = JSON.stringify({
            feedbackText: 'x'.repeat(MAX_FEEDBACK_TEXT_BYTES + 1),
        });
        expect(getUtf8ByteLength(serializedBody)).toBeLessThan(MAX_FEEDBACK_PAYLOAD_BYTES);

        const request = new NextRequest('http://localhost/api/feedback', {
            method: 'POST',
            body: serializedBody,
        });

        const response = await POST(request);
        expect(response.status).toBe(413);
        expect(mockAdd).not.toHaveBeenCalled();
    });

    test('POST rejects malformed JSON', async () => {
        const request = new NextRequest('http://localhost/api/feedback', {
            method: 'POST',
            body: '{"feedbackText":',
        });

        const response = await POST(request);
        expect(response.status).toBe(400);
        expect(mockAdd).not.toHaveBeenCalled();
    });

    test.each([
        ['null', 'null'],
        ['an array', '[]'],
        ['a primitive', '42'],
    ])('POST returns 400 for %s JSON request body', async (_label, body) => {
        const request = new NextRequest('http://localhost/api/feedback', {
            method: 'POST',
            body,
        });

        const response = await POST(request);
        const data = await response.json();

        expect(response.status).toBe(400);
        expect(data.error).toBe('Invalid request body');
        expect(mockAdd).not.toHaveBeenCalled();
        expect(mockConsumeRateLimit).not.toHaveBeenCalled();
    });

    /**
     * THE REPORT TRAVELS BESIDE THE WORDS (owner, 2026-10-10). It is its own field in the database
     * and a file attached to the letter; the letter's body carries the person's words and one line
     * saying what the file is about — no longer eight kilobytes of JSON under a sentence.
     */
    const report = {
        schema: 2,
        runningVersion: 'abc1234',
        route: '/studies/:id',
        environment: { userAgent: 'Mozilla/5.0 (iPad)', standalone: true },
        storage: { silent: [] },
        edits: { pending: 1, byState: { queued: 1 }, byCollection: { studyNotes: 1 }, oldestAgeMs: 4000 },
        events: [{ id: 'e1', at: 1, session: 1, name: 'route', data: { route: '/studies/:id', doc: 'a1b2c3d4' } }],
    };
    const post = async (body: Record<string, unknown>) => POST(new NextRequest('http://localhost/api/feedback', {
        method: 'POST', body: JSON.stringify(body),
    }));

    // BUG-20261020-feedback-ipad-said-mac: the caption uses the report's device signals.
    const macAgent = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/26.6.1 Safari/605.1.15';
    const deviceCases: Array<{ label: string; environment: Record<string, unknown>; device: string | null }> = [
        { label: 'desktop-class iPad installed app', environment: { userAgent: macAgent, maxTouchPoints: 5, standalone: true }, device: 'iPad (installed app)' },
        { label: 'desktop-class iPad browser tab', environment: { userAgent: macAgent, maxTouchPoints: 2, standalone: false }, device: 'iPad' },
        { label: 'Mac with one touch point', environment: { userAgent: macAgent, maxTouchPoints: 1, standalone: true }, device: 'Mac (installed app)' },
        { label: 'ordinary Mac browser tab', environment: { userAgent: macAgent, maxTouchPoints: 0, standalone: false }, device: 'Mac' },
        { label: 'older Mac report without touch metadata', environment: { userAgent: macAgent, standalone: true }, device: 'Mac (installed app)' },
        { label: 'untrusted numeric-string touch metadata', environment: { userAgent: macAgent, maxTouchPoints: '5', standalone: true }, device: 'Mac (installed app)' },
        { label: 'negative touch metadata', environment: { userAgent: macAgent, maxTouchPoints: -5, standalone: false }, device: 'Mac' },
        { label: 'non-numeric touch metadata', environment: { userAgent: macAgent, maxTouchPoints: {}, standalone: true }, device: 'Mac (installed app)' },
        { label: 'classic iPad without touch metadata', environment: { userAgent: 'Mozilla/5.0 (iPad; CPU OS 12_2 like Mac OS X)', standalone: true }, device: 'iPad (installed app)' },
        { label: 'iPhone with touch support', environment: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)', maxTouchPoints: 5, standalone: true }, device: 'iPhone (installed app)' },
        { label: 'Android with touch support', environment: { userAgent: 'Mozilla/5.0 (Linux; Android 14)', maxTouchPoints: 5, standalone: true }, device: 'Android (installed app)' },
        { label: 'Windows with touch support', environment: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', maxTouchPoints: 5, standalone: true }, device: 'Windows (installed app)' },
        { label: 'unknown agent with touch support', environment: { userAgent: 'Unrecognized browser', maxTouchPoints: 5, standalone: true }, device: null },
        { label: 'iPad with an untrusted standalone string', environment: { userAgent: macAgent, maxTouchPoints: 5, standalone: 'true' }, device: 'iPad' },
    ];
    test.each(deviceCases)('POST names $label without changing the report or feedback words', async ({ environment, device }) => {
        const diagnostics = { ...report, environment };
        const feedbackText = 'Keep my feedback words exactly as typed.';
        const response = await post({ feedbackText, feedbackType: 'bug', diagnostics });
        expect(response.status).toBe(200);
        const stored = mockAdd.mock.calls[0][0];
        expect(stored.text).toBe(feedbackText);
        expect(JSON.parse(stored.diagnostics)).toEqual(diagnostics);
        const email = mockSendMail.mock.calls[0][0];
        const summary = ['page /studies/:id', ...(device ? [device] : []), 'edits waiting to be sent: 1'].join(' · ');
        expect(email.text).toContain(summary);
        expect(email.html).toContain(summary);
        expect(email.text).toContain(feedbackText);
        const attached = email.attachments.find((item: { filename: string }) => item.filename === 'technical-details.json');
        expect(JSON.parse(String(attached.content))).toEqual(diagnostics);
    });

    /**
     * BUG-20261107-outdated-tab-refusal-unexplained: a report from a tab that outlived a deploy named only the tab's
     * version; that the server already served another build had to be found by hand. The letter says both when they
     * differ — the server knows its own build, so the send path still makes no extra request.
     */
    test.each([
        ['names the build the server serves when the tab runs another one', 'def5678', 'version abc1234 (server serves def5678) · page /studies/:id'],
        ['says only the version when the tab runs the build the server serves', 'abc1234', 'version abc1234 · page /studies/:id'],
    ])('POST %s', async (_label, served, line) => {
        const original = process.env.NEXT_PUBLIC_APP_VERSION;
        process.env.NEXT_PUBLIC_APP_VERSION = served;
        try {
            await post({ feedbackText: 'my edits were refused', feedbackType: 'bug', diagnostics: report });
        } finally {
            process.env.NEXT_PUBLIC_APP_VERSION = original;
        }
        const email = mockSendMail.mock.calls[0][0];
        expect(email.text).toContain(line);
        expect(email.html).toContain(line);
    });

    test('POST stores the report as its own field and attaches it to the letter as a file', async () => {
        const response = await post({ feedbackText: 'the note did not arrive', feedbackType: 'bug', images: [], diagnostics: report });
        expect(response.status).toBe(200);

        const storedDoc = mockAdd.mock.calls[0][0];
        expect(storedDoc.text).toBe('the note did not arrive');
        // A string, not a nested map: a report from a browser can be deeper than Firestore allows or
        // carry a reserved key, and refusing the document would cost the person their words.
        expect(JSON.parse(storedDoc.diagnostics)).toEqual(report);

        const email = mockSendMail.mock.calls[0][0];
        const file = email.attachments.find((attachment: { filename: string }) => attachment.filename === 'technical-details.json');
        expect(file).toMatchObject({ contentType: 'application/json' });
        expect(JSON.parse(String(file.content))).toEqual(report);
        expect(email.html).toContain('the note did not arrive');
        expect(email.html).toContain('technical-details.json');
        expect(email.html).not.toContain('"events"');
        expect(email.text).toContain('technical-details.json');
    });

    test('POST keeps an older app version\'s text as it came, report and all', async () => {
        const text = `still broken\n\n--- technical details (attached by the app) ---\n${JSON.stringify({ schema: 1, capturedAt: '2026-10-04T21:55:22.000Z' }, null, 2)}`;
        const response = await post({ feedbackText: text, feedbackType: 'bug' });
        expect(response.status).toBe(200);
        const storedDoc = mockAdd.mock.calls[0][0];
        expect(storedDoc.text).toBe(text);
        expect(storedDoc.diagnostics).toBeUndefined();
    });

    test.each([
        ['quotes the marker in its own words', 'I saw this label: --- technical details (attached by the app) --- and then my note disappeared', undefined],
        ['quotes it beside a separate report', 'my words with --- technical details (attached by the app) --- inside', { schema: 2, route: '/dashboard' }],
    ])('POST keeps every word when the person %s', async (_label, feedbackText, diagnostics) => {
        const response = await post({ feedbackText, feedbackType: 'bug', ...(diagnostics ? { diagnostics } : {}) });
        expect(response.status).toBe(200);
        expect(mockAdd.mock.calls[0][0].text).toBe(feedbackText);
    });

    test.each([
        ['a current app that sent no report', { diagnostics: null }],
        ['an unknown sender of an arbitrary object', {}],
    ])('POST keeps every word when the marker and a JSON object come from %s', async (_label, extra) => {
        const feedbackText = 'The literal broken label was: --- technical details (attached by the app) --- {"message":"these are my words"}';
        const response = await post({ feedbackText, feedbackType: 'bug', ...extra });
        expect(response.status).toBe(200);
        expect(mockAdd.mock.calls[0][0].text).toBe(feedbackText);
        expect(mockAdd.mock.calls[0][0].diagnostics).toBeUndefined();
    });

    test('POST attaches exactly the checked report, not a re-formatted copy that could outgrow the ceiling', async () => {
        await post({ feedbackText: 'words', feedbackType: 'bug', diagnostics: report });
        const email = mockSendMail.mock.calls[0][0];
        const file = email.attachments.find((attachment: { filename: string }) => attachment.filename === 'technical-details.json');
        expect(String(file.content)).toBe(JSON.stringify(report));
    });

    test.each([
        ['not an object', 'a string report', 'invalid'],
        ['an array', [1, 2, 3], 'invalid'],
        ['too large', { schema: 2, events: Array.from({ length: 3000 }, (_, index) => ({ id: `e${index}`, name: 'route', data: { route: '/studies/:id' } })) }, 'too-large'],
    ])('POST keeps the words when the report is %s, and says the report was dropped', async (_label, diagnostics, reason) => {
        const response = await post({ feedbackText: 'words first', feedbackType: 'bug', diagnostics });
        expect(response.status).toBe(200);
        const storedDoc = mockAdd.mock.calls[0][0];
        expect(storedDoc.text).toBe('words first');
        expect(storedDoc.diagnostics).toBeUndefined();
        expect(storedDoc.diagnosticsDropped).toBe(reason);
    });

    /**
     * A FEEDBACK LIVES 90 DAYS IN THE DATABASE (owner, 2026-10-10); the letter in the mailbox stays.
     * Firestore's TTL policy on `expiresAt` deletes the document by itself — the field must be a
     * timestamp, which a Date becomes through the Admin SDK.
     */
    test('POST gives every feedback a deletion date 90 days after it was sent', async () => {
        await post({ feedbackText: 'words', feedbackType: 'bug' });
        const storedDoc = mockAdd.mock.calls[0][0];
        expect(storedDoc.expiresAt).toBeInstanceOf(Date);
        expect(storedDoc.expiresAt.getTime() - Date.parse(storedDoc.createdAt)).toBe(90 * 24 * 60 * 60 * 1000);
    });

    /**
     * NO TTL WITHOUT BILLING. Firestore's own time-to-live needs a billed project, so each new
     * feedback clears the ones whose 90 days have passed — after the person has the answer.
     */
    const flushAfterResponse = () => new Promise(resolve => setTimeout(resolve, 0));

    test('POST clears feedback whose 90 days have passed, after answering', async () => {
        mockExpiredGet.mockResolvedValueOnce({ empty: false, size: 2, docs: [{ ref: 'old-1' }, { ref: 'old-2' }] });
        const response = await post({ feedbackText: 'words', feedbackType: 'bug' });
        expect(response.status).toBe(200);
        await flushAfterResponse();
        expect(mockWhere).toHaveBeenCalledWith('expiresAt', '<', expect.any(Date));
        expect(mockBatchDelete.mock.calls).toEqual([['old-1'], ['old-2']]);
        expect(mockBatchCommit).toHaveBeenCalledTimes(1);
    });

    test('POST keeps the feedback when clearing old ones fails', async () => {
        mockExpiredGet.mockRejectedValueOnce(new Error('index not ready'));
        const response = await post({ feedbackText: 'words', feedbackType: 'bug' });
        await flushAfterResponse();
        expect(response.status).toBe(200);
        expect(mockAdd).toHaveBeenCalledTimes(1);
        expect(mockBatchCommit).not.toHaveBeenCalled();
    });

    test('POST rejects more than 3 images instead of silently truncating them', async () => {
        const body = {
            feedbackText: 'Too many images',
            images: Array.from({ length: 4 }, () => 'data:image/png;base64,eA=='),
        };

        const request = new NextRequest('http://localhost/api/feedback', {
            method: 'POST',
            body: JSON.stringify(body),
        });

        const response = await POST(request);
        expect(response.status).toBe(400);
        expect(mockAdd).not.toHaveBeenCalled();
    });
});
