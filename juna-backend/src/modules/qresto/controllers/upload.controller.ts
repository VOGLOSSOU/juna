import { Request, Response } from 'express';
import uploadService from '@/services/upload.service';
import { QrestoValidationError } from '../utils/http.util';

export class QrestoUploadController {
  async uploadDishImage(req: Request & { file?: Express.Multer.File }, res: Response) {
    if (!req.file) throw new QrestoValidationError('Aucun fichier fourni.');
    uploadService.validateFileSize(req.file.size);
    const result = await uploadService.uploadImage(req.file.buffer, 'qresto-dishes', undefined, req.file.mimetype);
    res.status(201).json({ imageUrl: result.url });
  }
}

export default new QrestoUploadController();
