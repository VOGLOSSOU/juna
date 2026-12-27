import { z } from 'zod';

export const ticketIdParams = z.object({ id: z.string().uuid() });
export const createTicketSchema = z.object({
  orderId: z.string().uuid(),
  category: z.enum(['PAYMENT', 'DELIVERY', 'QUALITY', 'TECHNICAL', 'ACCOUNT', 'OTHER']),
  subject: z.string().trim().min(3).max(150),
  description: z.string().trim().min(3).max(4000),
}).strict();
export const resolveTicketSchema = z.object({
  action: z.enum(['NO_ORDER_CHANGE', 'CONFIRM_RECEIVED', 'CANCEL_ORDER', 'EXTEND_VALIDITY']),
  note: z.string().trim().min(3).max(2000),
  // Jours ajoutés à l'échéance actuelle du pass (jamais depuis aujourd'hui) —
  // requis uniquement pour une prolongation.
  extensionDays: z.number().int().min(1).max(365).optional(),
}).strict().superRefine((data, ctx) => {
  if (data.action === 'EXTEND_VALIDITY' && data.extensionDays === undefined) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['extensionDays'], message: 'Nombre de jours de prolongation requis.' });
  }
});
export const ticketListQuery = z.object({
  page: z.coerce.number().int().min(1).max(21474836).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED', 'ESCALATED']).optional(),
  // Toujours combiné à l'isolation par userId (non-admin) dans le service :
  // un client ne peut filtrer que parmi ses propres réclamations.
  orderId: z.string().uuid().optional(),
}).strict();
export type CreateJunaTicketDTO = z.infer<typeof createTicketSchema>;
export type ResolveJunaTicketDTO = z.infer<typeof resolveTicketSchema>;
export type TicketListDTO = z.infer<typeof ticketListQuery>;
