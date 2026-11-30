import { StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import {
  CookingPot,
  Bath,
  SprayCan,
  Utensils,
  Package,
  Sofa,
  Droplets,
} from 'lucide-react-native';
import type { ProductCategoryId } from '@/types';

interface ProductImageProps {
  categoryId: ProductCategoryId;
  productId?: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const PRODUCT_IMAGES: Record<string, number> = {
  'window-spray': require('@/assets/images/K1 - Szyba.png'),
  'furniture-spray': require('@/assets/images/K2 - Meble.png'),
  'bathroom-spray': require('@/assets/images/K3 - Lazienka.png'),
  'floor-soap': require('@/assets/images/K4 - Podloga.png'),
  'kitchen-dishes-spray': require('@/assets/images/K5 - Kuchnia - Naczynia.png'),
  'oven-grill-spray': require('@/assets/images/K6 - Kuchnia - Pierkarnik- Grill.png'),
  'kitchen-milk': require('@/assets/images/K7 - Kuchnia - Mleczko.png'),
  'dishwasher-gel': require('@/assets/images/K8 - Naczynia - Zel do zmywarki.png'),
  'dish-rinse': require('@/assets/images/K9 - Naczynia - Nablyszczacz.png'),
  'toilet-gel': require('@/assets/images/K10  - Toaleta.png'),
  'kitchen-spray': require('@/assets/images/K11 - Kuchnia.png'),
  'floor-shine': require('@/assets/images/K12 - Podłoga - efekt połysku.png'),
};

const CATEGORY_STYLES: Record<
  ProductCategoryId,
  {
    backgroundColor: string;
    color: string;
    label: string;
    Icon: typeof CookingPot;
  }
> = {
  kitchen: {
    backgroundColor: '#e6eddf',
    color: '#3b742f',
    label: 'Kuchnia',
    Icon: CookingPot,
  },
  bathroom: {
    backgroundColor: '#e4eddf',
    color: '#3b742f',
    label: 'Łazienka',
    Icon: Bath,
  },
  floors: {
    backgroundColor: '#f1e5d1',
    color: '#806a43',
    label: 'Podłogi',
    Icon: SprayCan,
  },
  dishes: {
    backgroundColor: '#e9e8e3',
    color: '#4e4d4d',
    label: 'Naczynia',
    Icon: Utensils,
  },
  windows: {
    backgroundColor: '#e9eff0',
    color: '#4e4d4d',
    label: 'Szyby',
    Icon: Package,
  },
  furniture: {
    backgroundColor: '#eee7dd',
    color: '#806a43',
    label: 'Meble',
    Icon: Sofa,
  },
  toilet: {
    backgroundColor: '#e4eddf',
    color: '#3b742f',
    label: 'Toaleta',
    Icon: Droplets,
  },
};

export function ProductImage({
  categoryId,
  productId,
  size = 'md',
}: ProductImageProps) {
  const category = CATEGORY_STYLES[categoryId] ?? CATEGORY_STYLES.kitchen;
  const Icon = category.Icon;
  const productImage = productId ? PRODUCT_IMAGES[productId] : undefined;

  const dimensions =
    size === 'sm'
      ? { width: 80, height: 80, iconSize: 28 }
      : size === 'lg'
        ? { width: '100%' as const, height: 256, iconSize: 76 }
        : { width: '100%' as const, height: 160, iconSize: 52 };

  return (
    <View
      style={[
        styles.container,
        {
          width: dimensions.width,
          height: dimensions.height,
          backgroundColor: '#ffffff',
        },
      ]}
    >
      {productImage ? (
        <Image
          source={productImage}
          style={styles.image}
          contentFit="contain"
          transition={180}
        />
      ) : (
        <Icon size={dimensions.iconSize} color={category.color} />
      )}

    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 20,
    overflow: 'hidden',
  },
  image: {
    width: '100%',
    height: '100%',
  },
  labelContainer: {
    position: 'absolute',
    bottom: 14,
    alignSelf: 'center',
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.75)',
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  label: {
    color: '#4e4d4d',
    fontSize: 12,
  },
});
