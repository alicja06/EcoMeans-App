import { StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import {
  CookingPot,
  Bath,
  SprayCan,
  Utensils,
} from 'lucide-react-native';
import { AppText } from '@/components/ui/AppText';

import type { ProductCategoryId } from '@/types';

interface ProductImageProps {
  categoryId: ProductCategoryId;
  productId?: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const PRODUCT_IMAGES: Record<string, number> = {
  'kitchen-foam': require('@/assets/images/spray-do-kuchni-ecomeans.jpg'),
  'bathroom-foam': require('@/assets/images/spray-do-lazienki-ecomeans.jpg'),
  'floor-concentrate': require('@/assets/images/plyn-do-podlog-ecomeans.jpg'),
  'floor-shine': require('@/assets/images/plyn-do-podlog-efekt-polysku-ecomeans.jpg'),
  'dish-soap': require('@/assets/images/plyn-do-naczyn-ecomeans.jpg'),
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
          backgroundColor: category.backgroundColor,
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

      {size === 'lg' && (
        <View style={styles.labelContainer}>
          <AppText style={styles.label}>{category.label}</AppText>
        </View>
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
