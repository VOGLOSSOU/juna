import { z } from 'zod';

export const slugParamSchema = z.object({ slug: z.string().min(1, 'slug requis') });

export const tableNumberParamSchema = slugParamSchema.extend({
  tableNumber: z.coerce.number().int().min(1).max(999),
});
