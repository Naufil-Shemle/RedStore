// Product IDs remain stable so existing orders and carts continue to reference the same entries.
const entries = [
  [
    "Red Printed T-Shirt",
    1,
    699,
    "T-shirts"
  ],
  [
    "Black Training Tee",
    6,
    799,
    "T-shirts"
  ],
  [
    "Black Running Shoes",
    2,
    1499,
    "Shoes"
  ],
  [
    "Grey Training Joggers",
    3,
    999,
    "Bottoms"
  ],
  [
    "Black Trail Shoes",
    10,
    1699,
    "Shoes"
  ],
  [
    "Training Socks",
    7,
    299,
    "Accessories"
  ],
  [
    "Sport Metal Watch",
    8,
    1299,
    "Accessories"
  ],
  [
    "Black Training Joggers",
    12,
    1099,
    "Bottoms"
  ],
  [
    "Grey High-Top Shoes",
    5,
    1599,
    "Shoes"
  ],
  [
    "Navy Training Polo",
    4,
    899,
    "T-shirts"
  ],
  [
    "Grey Slip-On Sneakers",
    11,
    1399,
    "Shoes"
  ],
  [
    "Sport Strap Watch",
    9,
    999,
    "Accessories"
  ],
  [
    "Smart Band 4",
    13,
    1999,
    "Accessories"
  ]
];
const startingStock = [150, 135, 75, 120, 45, 180, 60, 95, 55, 110, 35, 80, 30];
export const catalog = entries.map(([name, imageId, rupees, category], index) => ({
  id: index + 1, name, category, pricePaise: rupees * 100,
  stockQuantity: startingStock[index],
  image: imageId === 13 ? '/images/exclusive.png' : '/images/product-' + imageId + '.jpg',
  description: name + ' for everyday training and active lifestyles.', featured: index < 4
}));
