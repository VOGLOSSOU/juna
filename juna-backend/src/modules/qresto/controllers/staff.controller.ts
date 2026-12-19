import { Request, Response } from 'express';
import staffService from '../services/staff.service';

export class QrestoStaffController {
  async listStaff(req: Request, res: Response) {
    const accounts = await staffService.listStaff(req.params.slug);
    res.status(200).json(accounts);
  }

  async createStaff(req: Request, res: Response) {
    const account = await staffService.createStaff(req.params.slug, req.body);
    res.status(201).json(account);
  }

  async updateStaff(req: Request, res: Response) {
    const account = await staffService.updateStaff(req.params.slug, req.params.staffId, req.body);
    res.status(200).json(account);
  }

  async toggleActive(req: Request, res: Response) {
    const account = await staffService.toggleActive(req.params.slug, req.params.staffId);
    res.status(200).json(account);
  }
}

export default new QrestoStaffController();
