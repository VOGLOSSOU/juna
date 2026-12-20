import { Prisma } from '@prisma/client';
import { ValidationError } from './errors.util';

interface JunaSnapshotMeal {
  id: string;
  name: string;
  description: string;
  imageUrl: string | null;
  includedItems: Prisma.JsonValue;
  price: number;
  priceType: string;
  provider: { id: string; businessName: string };
}

/** Call with the current restaurant meal read inside the order transaction,
 * never the checkout price. Does not choose a commission rounding policy. */
export function buildJunaOrderMealSnapshot(meal: JunaSnapshotMeal, quantity = 1) {
  if (meal.priceType !== 'FIXED' || !Number.isSafeInteger(meal.price) || meal.price <= 0 ||
      !Number.isSafeInteger(quantity) || quantity <= 0 || meal.price * quantity > 2147483647) {
    throw new ValidationError('Prix final ou quantité invalide pour ce plat Juna.', 'JUNA_ORDER_SNAPSHOT_INVALID');
  }
  return {
    mealNameSnapshot: meal.name,
    junaProviderIdSnapshot: meal.provider.id,
    junaProviderNameSnapshot: meal.provider.businessName,
    mealUnitPriceSnapshot: meal.price,
    junaQuantity: quantity,
    mealContentSnapshot: JSON.parse(JSON.stringify({
      description: meal.description,
      imageUrl: meal.imageUrl,
      includedItems: meal.includedItems,
    })) as Prisma.InputJsonValue,
  };
}
