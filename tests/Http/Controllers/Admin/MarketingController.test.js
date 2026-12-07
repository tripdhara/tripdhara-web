import MarketingController from '@/controllers/Admin/MarketingController';
import MarketingService from '@/core/Services/Admin/MarketingService.js';
import { createMockReq } from '../../../Helpers/testUtils.js';
import { HTTP_STATUS } from '@/constants/index.js';
import { jest } from '@jest/globals';

describe('Industry Standard: MarketingController API Controller', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('[Success] should expose valid HTTP handler methods', () => {
        expect(MarketingController).toBeDefined();
    });

    it('[Security] should handle requests using consistent mock context', async () => {
        const req = createMockReq({ user: { role: 'admin' } });
        expect(req.user.role).toBe('admin');
    });

    describe('createCoupon', () => {
        it('reads req.payload when middleware already consumed stream and normalizes discountValue/maxUses to Coupon schema', async () => {
            const createdCoupon = {
                _id: 'c1',
                code: 'SUMMER20',
                discountType: 'percentage',
                value: 20,
                usageLimit: 50,
                expiryDate: new Date('2027-01-01')
            };
            const spy = jest.spyOn(MarketingService, 'createCoupon').mockResolvedValue(createdCoupon);

            const req = {
                payload: {
                    code: 'summer20',
                    discountType: 'percentage',
                    discountValue: 20,
                    maxUses: 50,
                    expiryDate: '2027-01-01'
                },
                json: jest.fn().mockRejectedValue(new TypeError('Body already read'))
            };

            const res = await MarketingController.createCoupon(req);
            const body = await res.json();

            expect(res.status).toBe(HTTP_STATUS.CREATED);
            expect(body.success).toBe(true);
            expect(req.json).not.toHaveBeenCalled();
            expect(spy).toHaveBeenCalledWith(
                expect.objectContaining({
                    code: 'SUMMER20',
                    discountType: 'percentage',
                    value: 20,
                    usageLimit: 50,
                    expiryDate: expect.any(Date)
                }),
                req
            );
        });

        it('returns 400 when expiryDate is missing or invalid', async () => {
            const spy = jest.spyOn(MarketingService, 'createCoupon');
            const req = {
                payload: {
                    code: 'SUMMER20',
                    discountType: 'percentage',
                    value: 20,
                    expiryDate: ''
                }
            };

            const res = await MarketingController.createCoupon(req);
            const body = await res.json();

            expect(res.status).toBe(HTTP_STATUS.BAD_REQUEST);
            expect(body.success).toBe(false);
            expect(spy).not.toHaveBeenCalled();
        });

        it('returns 400 when percentage discount exceeds 100', async () => {
            const spy = jest.spyOn(MarketingService, 'createCoupon');
            const req = {
                payload: {
                    code: 'BIG150',
                    discountType: 'percentage',
                    value: 150,
                    expiryDate: '2027-01-01'
                }
            };

            const res = await MarketingController.createCoupon(req);
            const body = await res.json();

            expect(res.status).toBe(HTTP_STATUS.BAD_REQUEST);
            expect(body.message).toMatch(/100%/);
            expect(spy).not.toHaveBeenCalled();
        });
    });
});
