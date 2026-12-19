import { Request, Response } from 'express';
import tableService from '../services/table.service';

export class QrestoTableController {
  async listTables(req: Request, res: Response) {
    const tables = await tableService.listTables(req.params.slug);
    res.status(200).json(tables);
  }

  async getTable(req: Request, res: Response) {
    const table = await tableService.getTable(req.params.slug, Number(req.params.tableNumber));
    res.status(200).json(table);
  }

  async getActiveSession(req: Request, res: Response) {
    const session = await tableService.getActiveSession(req.params.slug, Number(req.params.tableNumber));
    res.status(200).json(session);
  }

  async requestBill(req: Request, res: Response) {
    const table = await tableService.requestBill(req.params.slug, Number(req.params.tableNumber));
    res.status(200).json(table);
  }

  async releaseTable(req: Request, res: Response) {
    const table = await tableService.releaseTable(req.params.slug, Number(req.params.tableNumber));
    res.status(200).json(table);
  }

  async createTable(req: Request, res: Response) {
    const table = await tableService.createTable(req.params.slug, req.body);
    res.status(201).json(table);
  }

  async updateTableNumber(req: Request, res: Response) {
    const table = await tableService.updateTableNumber(req.params.slug, req.params.tableId, req.body);
    res.status(200).json(table);
  }

  async deleteTable(req: Request, res: Response) {
    await tableService.deleteTable(req.params.slug, Number(req.params.tableNumber));
    res.status(204).send();
  }
}

export default new QrestoTableController();
