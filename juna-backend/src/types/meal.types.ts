import { MealType, Prisma } from '@prisma/client';

export interface MealIncludedItem { label: string; quantity?: number; }

export interface CreateMealDTO {
  includedItems?: MealIncludedItem[];
  providerId: string;
  name: string;
  description: string;
  price: number;
  imageUrl?: string;
  mealType: MealType;
}

export interface UpdateMealDTO {
  includedItems?: MealIncludedItem[] | null;
  name?: string;
  description?: string;
  price?: number;
  imageUrl?: string;
  mealType?: MealType;
  isActive?: boolean;
}

export interface MealFilters {
  providerId?: string;
  mealType?: MealType;
  isActive?: boolean;
  search?: string;
}

export interface MealSortOptions {
  sortBy?: 'price' | 'name' | 'createdAt';
  order?: 'asc' | 'desc';
}

// Type pour la réponse avec provider
export interface MealWithProvider {
  includedItems: Prisma.JsonValue;
  id: string;
  providerId: string;
  name: string;
  description: string;
  price: number;
  imageUrl: string | null;
  mealType: MealType;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
  provider: {
    id: string;
    businessName: string;
  };
}
