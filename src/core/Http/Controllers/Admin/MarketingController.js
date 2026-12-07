import MarketingService from '@/core/Services/Admin/MarketingService.js';
import { HTTP_STATUS, RESPONSE_MESSAGES } from '@/core/Constants/index.js';
import Controller from '@/core/Controllers/Controller.js';
import { z } from 'zod';
import AppError from '@/core/Helpers/AppError.js';

const bannerSchema = z.object({
  title: z.string().trim().min(2, 'Banner title must be at least 2 characters'),
    imageUrl: z.string().url('Valid image URL is required'),
    linkUrl: z.union([z.string().url('Valid target URL is required'), z.literal('')]).optional(),
    link: z.union([z.string().url('Valid target URL is required'), z.literal('')]).optional(),
    position: z.coerce.number().int().optional(),
    isActive: z.coerce.boolean().optional()
});

    const couponBaseSchema = z.object({
        code: z.string().trim().min(3, 'Coupon code must be at least 3 characters').max(40, 'Coupon code cannot exceed 40 characters'),
        discountType: z.enum(['percentage', 'fixed']),
  value: z.coerce.number().positive('Discount value must be greater than 0').optional(),
        discountValue: z.coerce.number().positive('Discount value must be greater than 0').optional(),
        usageLimit: z.coerce.number().int().min(0, 'Max uses cannot be negative').optional(),
        maxUses: z.coerce.number().int().min(0, 'Max uses cannot be negative').optional(),
        minOrderAmount: z.coerce.number().min(0).optional(),
        maxDiscount: z.coerce.number().min(0).optional(),
        expiryDate: z.string().min(1, 'Expiry date is required').refine((val) => !isNaN(Date.parse(val)), {
            message: 'Valid expiry date is required'
        }),
        isActive: z.coerce.boolean().optional()
    });

    const couponSchema = couponBaseSchema
        .refine(data => (data.value ?? data.discountValue) !== undefined, {
            message: 'Discount value is required',
            path: ['value']
        })
        .refine(data => data.discountType !== 'percentage' || (data.value ?? data.discountValue ?? 0) <= 100, {
            message: 'Percentage discount cannot exceed 100%',
            path: ['value']
        });

    const parseWithSchema = (schema, rawBody) => {
        const result = schema.safeParse(rawBody);
        if (!result.success) {
            const firstMessage = result.error?.issues?.[0]?.message || RESPONSE_MESSAGES.ERROR.VALIDATION;
            throw new AppError(firstMessage, HTTP_STATUS.BAD_REQUEST);
        }
        return result.data;
    };

    const getRequestBody = async (req) => {
        if (req?.payload !== undefined) return req.payload;
        if (req?.jsonBody !== undefined) return req.jsonBody;
        return await req.json();
    };

    const normalizeCouponPayload = (data, { isPartial = false } = {}) => {
        const payload = {};
        if (data.code !== undefined) payload.code = data.code.trim().toUpperCase();
        if (data.discountType !== undefined) payload.discountType = data.discountType;

        const resolvedValue = data.value ?? data.discountValue;
        if (resolvedValue !== undefined) payload.value = resolvedValue;

        const resolvedUsageLimit = data.usageLimit ?? data.maxUses;
        if (resolvedUsageLimit !== undefined) payload.usageLimit = resolvedUsageLimit;
        else if (!isPartial) payload.usageLimit = 0;

        if (data.minOrderAmount !== undefined) payload.minOrderAmount = data.minOrderAmount;
        if (data.maxDiscount !== undefined) payload.maxDiscount = data.maxDiscount;
        if (data.expiryDate !== undefined) payload.expiryDate = new Date(data.expiryDate);
        if (data.isActive !== undefined) payload.isActive = data.isActive;
        return payload;
    };

    /**
     * MarketingController (Admin Role)
     * Platform-wide promotions, dynamic banners, and discount coupons.
     */
    class MarketingController extends Controller {

    // GET /admin/marketing/banners
    async getBanners(req) {
        try {
            const banners = await MarketingService.getBanners();
            return this.success(HTTP_STATUS.OK, RESPONSE_MESSAGES.ADMIN.BANNERS_FETCHED, { banners });
        } catch (error) {
            if (error instanceof AppError) return this.error(error.statusCode, error.message);
            return this.error(HTTP_STATUS.INTERNAL_SERVER_ERROR, RESPONSE_MESSAGES.ERROR.SERVER_ERROR);
        }
    }

  // POST /admin/marketing/banners
  async addBanner(req) {
        try {
            const rawBody = await getRequestBody(req);
            const data = parseWithSchema(bannerSchema, rawBody);
            const payload = {
                ...data,
                ...(data.linkUrl !== undefined && data.link === undefined ? { link: data.linkUrl || null } : {})
            };

            const banner = await MarketingService.createBanner(payload, req);
            return this.success(HTTP_STATUS.CREATED, RESPONSE_MESSAGES.SUCCESS.CREATED, { banner });
        } catch (error) {
            if (error instanceof AppError) return this.error(error.statusCode, error.message);
            return this.error(HTTP_STATUS.INTERNAL_SERVER_ERROR, error.message || RESPONSE_MESSAGES.ERROR.SERVER_ERROR);
        }
    }

  // PUT /admin/marketing/banners/:id
  async updateBanner(req, { params }) {
        try {
            const rawBody = await getRequestBody(req);
            const data = parseWithSchema(bannerSchema.partial(), rawBody);
            const payload = {
                ...data,
                ...(data.linkUrl !== undefined && data.link === undefined ? { link: data.linkUrl || null } : {})
            };

            const banner = await MarketingService.updateBanner(params.id, payload, req);
            return this.success(HTTP_STATUS.OK, RESPONSE_MESSAGES.SUCCESS.UPDATED, { banner });
        } catch (error) {
            if (error instanceof AppError) return this.error(error.statusCode, error.message);
            return this.error(HTTP_STATUS.INTERNAL_SERVER_ERROR, error.message || RESPONSE_MESSAGES.ERROR.SERVER_ERROR);
        }
    }

  // DELETE /admin/marketing/banners/:id
  async deleteBanner(req, { params }) {
        try {
            await MarketingService.deleteBanner(params.id, req);
            return this.success(HTTP_STATUS.OK, RESPONSE_MESSAGES.SUCCESS.DELETED);
        } catch (error) {
            if (error instanceof AppError) return this.error(error.statusCode, error.message);
            return this.error(HTTP_STATUS.INTERNAL_SERVER_ERROR, error.message || RESPONSE_MESSAGES.ERROR.SERVER_ERROR);
        }
    }

  // GET /admin/marketing/coupons
  async getCoupons(req) {
        try {
            const coupons = await MarketingService.getCoupons();
            return this.success(HTTP_STATUS.OK, RESPONSE_MESSAGES.ADMIN.COUPONS_FETCHED, { coupons });
        } catch (error) {
            if (error instanceof AppError) return this.error(error.statusCode, error.message);
            return this.error(HTTP_STATUS.INTERNAL_SERVER_ERROR, RESPONSE_MESSAGES.ERROR.SERVER_ERROR);
        }
    }

  // POST /admin/marketing/coupons
  async createCoupon(req) {
        try {
            const rawBody = await getRequestBody(req);
            const data = parseWithSchema(couponSchema, rawBody);
            const payload = normalizeCouponPayload(data);

            const coupon = await MarketingService.createCoupon(payload, req);
            return this.success(HTTP_STATUS.CREATED, RESPONSE_MESSAGES.SUCCESS.CREATED, { coupon });
        } catch (error) {
            if (error instanceof AppError) return this.error(error.statusCode, error.message);
            return this.error(HTTP_STATUS.INTERNAL_SERVER_ERROR, error.message || RESPONSE_MESSAGES.ERROR.SERVER_ERROR);
        }
    }

  // PUT /admin/marketing/coupons/:id
  async updateCoupon(req, { params }) {
        try {
            const rawBody = await getRequestBody(req);
            const data = parseWithSchema(
                couponBaseSchema.partial().refine(
                    d => d.discountType !== 'percentage' || (d.value ?? d.discountValue ?? 0) <= 100,
                    { message: 'Percentage discount cannot exceed 100%', path: ['value'] }
                ),
                rawBody
            );
            const payload = normalizeCouponPayload(data, { isPartial: true });

            const coupon = await MarketingService.updateCoupon(params.id, payload, req);
            return this.success(HTTP_STATUS.OK, RESPONSE_MESSAGES.SUCCESS.UPDATED, { coupon });
        } catch (error) {
            if (error instanceof AppError) return this.error(error.statusCode, error.message);
            return this.error(HTTP_STATUS.INTERNAL_SERVER_ERROR, error.message || RESPONSE_MESSAGES.ERROR.SERVER_ERROR);
        }
    }

  // DELETE /admin/marketing/coupons/:id
  async deleteCoupon(req, { params }) {
        try {
            await MarketingService.deleteCoupon(params.id, req);
            return this.success(HTTP_STATUS.OK, RESPONSE_MESSAGES.SUCCESS.DELETED);
        } catch (error) {
            if (error instanceof AppError) return this.error(error.statusCode, error.message);
            return this.error(HTTP_STATUS.INTERNAL_SERVER_ERROR, error.message || RESPONSE_MESSAGES.ERROR.SERVER_ERROR);
        }
    }
}

const marketingController = new MarketingController();
export default marketingController;
