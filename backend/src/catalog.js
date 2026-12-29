const names = [
  'Red Printed T-Shirt', 'Black Training Tee', 'Performance Running Shoes', 'Grey Training Joggers',
  'Black Running Shoes', 'Training Socks', 'Sport Watch', 'Workout Shorts',
  'Classic Sports Shoes', 'Athletic T-Shirt', 'Training Sneakers', 'Sports Backpack'
];
const prices = [5000, 4200, 8900, 6400, 9200, 1800, 7500, 3800, 8100, 4600, 8600, 5900];
export const catalog = names.map((name, index) => ({
  id: index + 1, name, price: prices[index], image: `/images/product-${index + 1}.jpg`,
  description: `${name} for everyday training and active lifestyles.`, featured: index < 4
}));
