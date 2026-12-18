-- ============================================================================
-- Tadka Table — 004_seed_cafe_delight.sql
-- Idempotent Seed for Demo / First Production Restaurant: Cafe Delight
-- ============================================================================

DO $$
DECLARE
  v_rest_id UUID := '11111111-1111-4111-8111-111111111111';
  v_cat_burgers UUID := '22222222-2222-4222-8222-000000000001';
  v_cat_pizza UUID := '22222222-2222-4222-8222-000000000002';
  v_cat_starters UUID := '22222222-2222-4222-8222-000000000003';
  v_cat_mains UUID := '22222222-2222-4222-8222-000000000004';
  v_cat_sandwiches UUID := '22222222-2222-4222-8222-000000000005';
  v_cat_desserts UUID := '22222222-2222-4222-8222-000000000006';
  v_cat_beverages UUID := '22222222-2222-4222-8222-000000000007';

  v_t1 UUID := '33333333-3333-4333-8333-000000000001';
  v_t2 UUID := '33333333-3333-4333-8333-000000000002';
  v_t3 UUID := '33333333-3333-4333-8333-000000000003';
  v_t4 UUID := '33333333-3333-4333-8333-000000000004';
  v_t5 UUID := '33333333-3333-4333-8333-000000000005';
  v_t6 UUID := '33333333-3333-4333-8333-000000000006';
BEGIN
  -- 1. Restaurant
  INSERT INTO public.restaurants (
    id, slug, name, brand_subtitle, tagline, address, phone, email, opening_hours
  )
  VALUES (
    v_rest_id,
    'cafe-delight',
    'Cafe Delight',
    'Artisan Kitchen & Specialty Roastery',
    'Freshly prepared. Beautifully served.',
    '42 Courtyard Lane, Indiranagar, Bengaluru 560038',
    '+91 80 4128 9200',
    'hello@cafedelight.in',
    '08:30 AM – 11:30 PM (Mon–Sun)'
  )
  ON CONFLICT (slug) DO NOTHING;

  -- 2. Settings
  INSERT INTO public.restaurant_settings (
    restaurant_id, tax_rate_percent, service_charge_percent, currency_symbol, gst_number, wifi_password, order_seq
  )
  VALUES (
    v_rest_id, 5.00, 0.00, '₹', '29AABCC4821K1Z5', 'Delight@Roast26', 1046
  )
  ON CONFLICT (restaurant_id) DO NOTHING;

  -- 3. Tables + QR Sessions
  INSERT INTO public.tables (id, restaurant_id, table_number, label, capacity, zone, occupancy_status, is_active)
  VALUES
    (v_t1, v_rest_id, 1, 'Table 01', 2, 'Window Booth', 'occupied', TRUE),
    (v_t2, v_rest_id, 2, 'Table 02', 4, 'Main Dining', 'occupied', TRUE),
    (v_t3, v_rest_id, 3, 'Table 03', 4, 'Main Dining', 'occupied', TRUE),
    (v_t4, v_rest_id, 4, 'Table 04', 6, 'Garden Patio', 'available', TRUE),
    (v_t5, v_rest_id, 5, 'Table 05', 2, 'Chef Counter', 'occupied', TRUE),
    (v_t6, v_rest_id, 6, 'Table 06', 4, 'Garden Patio', 'reserved', TRUE)
  ON CONFLICT (restaurant_id, table_number) DO NOTHING;

  INSERT INTO public.qr_sessions (restaurant_id, table_id, token, is_active)
  VALUES
    (v_rest_id, v_t1, 'cd-t01-9k4m2x7p', TRUE),
    (v_rest_id, v_t2, 'cd-t02-5n8q3v6r', TRUE),
    (v_rest_id, v_t3, 'cd-t03-2w7j9c4t', TRUE),
    (v_rest_id, v_t4, 'cd-t04-8p3f6h1z', TRUE),
    (v_rest_id, v_t5, 'cd-t05-4m9x2k5b', TRUE),
    (v_rest_id, v_t6, 'cd-t06-6r2v8n3d', TRUE)
  ON CONFLICT (token) DO NOTHING;

  -- 4. Categories
  INSERT INTO public.menu_categories (id, restaurant_id, name, sort_order)
  VALUES
    (v_cat_burgers, v_rest_id, 'Burgers', 1),
    (v_cat_pizza, v_rest_id, 'Pizza', 2),
    (v_cat_starters, v_rest_id, 'Starters', 3),
    (v_cat_mains, v_rest_id, 'Main Course', 4),
    (v_cat_sandwiches, v_rest_id, 'Sandwiches', 5),
    (v_cat_desserts, v_rest_id, 'Desserts', 6),
    (v_cat_beverages, v_rest_id, 'Beverages', 7)
  ON CONFLICT (restaurant_id, name) DO NOTHING;

  -- 5. Menu Items (24 curated dishes)
  INSERT INTO public.menu_items (
    id, restaurant_id, category_id, name, description, price, image_url,
    is_bestseller, is_recommended, is_special_offer, offer_label, is_veg, prep_time_minutes, calories, customizations
  )
  VALUES
    ('44444444-4444-4444-8444-000000000001', v_rest_id, v_cat_burgers, 'Truffle Gold Brioche Burger',
     'Flame-seared signature patty layered with aged sharp cheddar, caramelized shallots, heirloom tomato, oakleaf lettuce, and black truffle aioli in toasted butter brioche.',
     445, '/images/burger-truffle.jpg', TRUE, TRUE, TRUE, 'Chef Signature', FALSE, 14, 690,
     '[{"id":"c-1a","label":"Extra Aged Cheddar","priceDelta":65},{"id":"c-1b","label":"Double Seared Patty","priceDelta":140},{"id":"c-1c","label":"Gluten-Free Bun","priceDelta":50},{"id":"c-1d","label":"Crispy Jalapeño Crunch","priceDelta":40}]'::jsonb),
    ('44444444-4444-4444-8444-000000000002', v_rest_id, v_cat_burgers, 'Double Ember Smash Burger',
     'Two lacy-edged crispy smash patties stacked with molten American cheese, charred onions, house dill pickles, and smoky chipotle glaze on a potato roll.',
     415, '/images/burger-smash.jpg', TRUE, FALSE, FALSE, NULL, FALSE, 12, 740,
     '[{"id":"c-2a","label":"Add Smoky Sauce Dip","priceDelta":35},{"id":"c-2b","label":"Extra Cheese Slice","priceDelta":55},{"id":"c-2c","label":"Make It Spicy","priceDelta":0}]'::jsonb),
    ('44444444-4444-4444-8444-000000000003', v_rest_id, v_cat_burgers, 'Crisp Herb Paneer & Slaw Burger',
     'Golden panko-crusted malai paneer steak with spiced mango-mint slaw, pickled red onions, and roasted garlic mayo inside a sesame milk bun.',
     365, '/images/burger-truffle.jpg', FALSE, TRUE, FALSE, NULL, TRUE, 12, 590,
     '[{"id":"c-3a","label":"Extra Cheddar Melt","priceDelta":55},{"id":"c-3b","label":"Side Rosemary Fries","priceDelta":110}]'::jsonb),
    ('44444444-4444-4444-8444-000000000004', v_rest_id, v_cat_burgers, 'Portobello & Caramelized Brie Burger',
     'Balsamic-roasted whole portobello cap glazed with warm brie, crispy shallots, wild arugula, and Dijon honey emulsion.',
     385, '/images/burger-smash.jpg', FALSE, FALSE, FALSE, NULL, TRUE, 13, 520,
     '[{"id":"c-4a","label":"Add Truffle Oil Drizzle","priceDelta":75},{"id":"c-4b","label":"No Onion","priceDelta":0}]'::jsonb),

    ('44444444-4444-4444-8444-000000000005', v_rest_id, v_cat_pizza, 'Wood-Fired Burrata & Basil Pizza',
     '48-hour fermented sourdough Neapolitan crust topped with crushed San Marzano tomatoes, creamy pugliese burrata, sweet basil, and cold-pressed olive oil.',
     575, '/images/pizza-burrata.jpg', TRUE, TRUE, FALSE, NULL, TRUE, 16, 820,
     '[{"id":"c-5a","label":"Extra Creamy Burrata","priceDelta":130},{"id":"c-5b","label":"Chili Honey Drizzle","priceDelta":45},{"id":"c-5c","label":"12-inch Large Upgrade","priceDelta":160}]'::jsonb),
    ('44444444-4444-4444-8444-000000000006', v_rest_id, v_cat_pizza, 'Smoked Pepperoni & Hot Honey',
     'Blistered artisan dough with fior di latte mozzarella, crispy cured pepperoni cups, pickled Fresno chilies, and wildflower hot honey.',
     615, '/images/pizza-burrata.jpg', FALSE, FALSE, TRUE, '15% Combo Save', FALSE, 16, 910,
     '[{"id":"c-6a","label":"Extra Pepperoni","priceDelta":120},{"id":"c-6b","label":"Garlic Herb Crust Dip","priceDelta":45}]'::jsonb),
    ('44444444-4444-4444-8444-000000000007', v_rest_id, v_cat_pizza, 'Wild Mushroom & Roasted Garlic Flatbread',
     'White-sauce sourdough pie finished with thyme-roasted cremini mushrooms, smoked scamorza, truffle pecorino, and microgreens.',
     535, '/images/pizza-burrata.jpg', FALSE, FALSE, FALSE, NULL, TRUE, 15, 760,
     '[{"id":"c-7a","label":"Add Caramelized Onions","priceDelta":40},{"id":"c-7b","label":"Gluten-Free Crust","priceDelta":80}]'::jsonb),

    ('44444444-4444-4444-8444-000000000008', v_rest_id, v_cat_starters, 'Truffle Parmesan Rosemary Fries',
     'Twice-cooked skin-on Idaho potato batons tossed in white truffle oil, 24-month Parmigiano-Reggiano, crispy rosemary, and roasted garlic aioli.',
     275, '/images/starter-truffle-fries.jpg', TRUE, FALSE, FALSE, NULL, TRUE, 8, 440,
     '[{"id":"c-8a","label":"Extra Garlic Aioli","priceDelta":35},{"id":"c-8b","label":"Melted Cheddar Pour","priceDelta":65}]'::jsonb),
    ('44444444-4444-4444-8444-000000000009', v_rest_id, v_cat_starters, 'Saffron & Mozzarella Arancini',
     'Golden risotto spheres stuffed with molten bocconcini, served over velvety smoked red pepper coulis and herb oil.',
     325, '/images/main-risotto.jpg', FALSE, TRUE, FALSE, NULL, TRUE, 10, 480,
     '[{"id":"c-9a","label":"Extra Piece (+2 pcs)","priceDelta":110},{"id":"c-9b","label":"Spicy Arrabbiata Dip","priceDelta":35}]'::jsonb),
    ('44444444-4444-4444-8444-000000000010', v_rest_id, v_cat_starters, 'Charred Peri-Peri Chicken Skewers',
     'Tender yogurt-marinated chicken morsels blistered over open flame, glazed with citrus peri-peri butter and served with cooling mint labneh.',
     365, '/images/main-risotto.jpg', FALSE, FALSE, FALSE, NULL, FALSE, 12, 410,
     '[{"id":"c-10a","label":"Mild Spice Level","priceDelta":0},{"id":"c-10b","label":"Extra Mint Labneh","priceDelta":40}]'::jsonb),
    ('44444444-4444-4444-8444-000000000011', v_rest_id, v_cat_starters, 'Loaded Nacho & Guacamole Platter',
     'Stone-ground corn tortilla crisps layered with charred corn salsa, aged queso, pickled jalapeños, and freshly smashed Hass avocado.',
     310, '/images/starter-truffle-fries.jpg', FALSE, FALSE, FALSE, NULL, TRUE, 9, 560,
     '[{"id":"c-11a","label":"Add Pulled BBQ Chicken","priceDelta":95},{"id":"c-11b","label":"Extra Guacamole","priceDelta":75}]'::jsonb),

    ('44444444-4444-4444-8444-000000000012', v_rest_id, v_cat_mains, 'Wild Mushroom & Black Truffle Risotto',
     'Slow-simmered Carnaroli rice folded with porcini reduction, seared chanterelles, mascarpone butter, crispy sage, and shaved aged parmesan.',
     545, '/images/main-risotto.jpg', TRUE, TRUE, FALSE, NULL, TRUE, 18, 650,
     '[{"id":"c-12a","label":"Add Grilled Herb Chicken","priceDelta":125},{"id":"c-12b","label":"Extra Shaved Parmesan","priceDelta":55}]'::jsonb),
    ('44444444-4444-4444-8444-000000000013', v_rest_id, v_cat_mains, 'Herb-Crusted Tuscan Chicken Bowl',
     'Pan-roasted free-range chicken breast over saffron herb rice, blistered cherry tomatoes, sautéed baby spinach, and lemon caper jus.',
     525, '/images/main-risotto.jpg', FALSE, FALSE, FALSE, NULL, FALSE, 18, 610,
     '[{"id":"c-13a","label":"Swap Rice for Garlic Mash","priceDelta":45},{"id":"c-13b","label":"Extra Jus on Side","priceDelta":30}]'::jsonb),
    ('44444444-4444-4444-8444-000000000014', v_rest_id, v_cat_mains, 'Creamy Smoked Makhani Penne',
     'Al dente bronze-die penne tossed in a silky spiced tomato-cashew velvety reduction with charred paneer cubes and toasted garlic sourdough.',
     465, '/images/main-risotto.jpg', FALSE, FALSE, TRUE, 'Guest Favorite', TRUE, 15, 690,
     '[{"id":"c-14a","label":"Add Burrata Crown","priceDelta":120},{"id":"c-14b","label":"Extra Garlic Bread","priceDelta":65}]'::jsonb),

    ('44444444-4444-4444-8444-000000000015', v_rest_id, v_cat_sandwiches, 'Sourdough Herb Chicken & Avocado Club',
     'Country sourdough toasted in cultured butter with roasted herb chicken, smashed avocado, crisp romaine, heirloom tomato, and wholegrain honey mustard.',
     375, '/images/sandwich-sourdough.jpg', TRUE, FALSE, FALSE, NULL, FALSE, 11, 540,
     '[{"id":"c-15a","label":"Add Side Truffle Fries","priceDelta":115},{"id":"c-15b","label":"Add Sunny Fried Egg","priceDelta":45}]'::jsonb),
    ('44444444-4444-4444-8444-000000000016', v_rest_id, v_cat_sandwiches, 'Pesto Burrata & Roasted Tomato Panini',
     'Rosemary focaccia pressed golden with house-pounded Ligurian basil pesto, fresh mozzarella, slow-roasted tomatoes, and balsamic glaze.',
     345, '/images/sandwich-pesto.jpg', FALSE, TRUE, FALSE, NULL, TRUE, 10, 495,
     '[{"id":"c-16a","label":"Add Avocado Slices","priceDelta":70},{"id":"c-16b","label":"Extra Pesto Dip","priceDelta":40}]'::jsonb),
    ('44444444-4444-4444-8444-000000000017', v_rest_id, v_cat_sandwiches, 'Caramelized Onion & Aged Gruyère Melt',
     'Thick-cut artisanal brioche filled with slow-braised thyme onions, melted Gruyère, cheddar, and cracked peppercorn mustard.',
     335, '/images/sandwich-pesto.jpg', FALSE, FALSE, FALSE, NULL, TRUE, 10, 580,
     '[{"id":"c-17a","label":"Pair with Tomato Bisque Cup","priceDelta":95}]'::jsonb),

    ('44444444-4444-4444-8444-000000000018', v_rest_id, v_cat_desserts, 'Classic Espresso Mascarpone Tiramisu',
     'House-baked savoiardi soaked in single-origin Cafe Delight espresso, layered with whipped Italian mascarpone and Valrhona dark cocoa.',
     325, '/images/dessert-tiramisu.jpg', TRUE, TRUE, FALSE, NULL, TRUE, 6, 430,
     '[{"id":"c-18a","label":"Extra Espresso Shot Pour","priceDelta":55},{"id":"c-18b","label":"Make It Decaf","priceDelta":0}]'::jsonb),
    ('44444444-4444-4444-8444-000000000019', v_rest_id, v_cat_desserts, 'Belgian Molten Chocolate Fondant',
     'Warm 70% dark couverture cake with a flowing ganache center, served alongside Madagascar vanilla bean gelato and sea salt flakes.',
     345, '/images/dessert-chocolate.jpg', FALSE, FALSE, TRUE, 'Fresh Baked', TRUE, 12, 510,
     '[{"id":"c-19a","label":"Extra Vanilla Gelato Scoop","priceDelta":85},{"id":"c-19b","label":"Roasted Hazelnut Praline","priceDelta":55}]'::jsonb),
    ('44444444-4444-4444-8444-000000000020', v_rest_id, v_cat_desserts, 'Burnt Basque Caramel Cheesecake',
     'Creamy caramelized San Sebastián cheesecake with a custard-like center and warm salted jaggery-butterscotch drizzle.',
     315, '/images/dessert-tiramisu.jpg', FALSE, FALSE, FALSE, NULL, TRUE, 5, 470,
     '[{"id":"c-20a","label":"Berry Compote Topping","priceDelta":55}]'::jsonb),

    ('44444444-4444-4444-8444-000000000021', v_rest_id, v_cat_beverages, 'Salted Caramel Cold Brew Latte',
     '18-hour slow-steeped Chikmagalur Arabica cold brew layered over silky oat milk, burnt caramel reduction, and vanilla sweet cream.',
     245, '/images/bev-iced-latte.jpg', TRUE, FALSE, FALSE, NULL, TRUE, 5, 190,
     '[{"id":"c-21a","label":"Oat Milk (Default)","priceDelta":0},{"id":"c-21b","label":"Almond Milk","priceDelta":30},{"id":"c-21c","label":"Extra Espresso Shot","priceDelta":50}]'::jsonb),
    ('44444444-4444-4444-8444-000000000022', v_rest_id, v_cat_beverages, 'Saffron Mango & Yuzu Botanical Spritz',
     'Sparkling Alphonso mango reduction infused with Kashmiri saffron strands, Japanese yuzu zest, and crushed garden rosemary.',
     235, '/images/bev-iced-latte.jpg', FALSE, TRUE, FALSE, NULL, TRUE, 4, 135,
     '[{"id":"c-22a","label":"Less Ice","priceDelta":0},{"id":"c-22b","label":"Zero Added Sugar","priceDelta":0}]'::jsonb),
    ('44444444-4444-4444-8444-000000000023', v_rest_id, v_cat_beverages, 'Spiced Belgian Hot Chocolate',
     'Velvety melted 64% dark chocolate whisked with steamed milk, Ceylon cinnamon, and torched marshmallow crown.',
     225, '/images/bev-iced-latte.jpg', FALSE, FALSE, FALSE, NULL, TRUE, 6, 280,
     '[{"id":"c-23a","label":"Add Espresso Shot (Mocha)","priceDelta":45}]'::jsonb),
    ('44444444-4444-4444-8444-000000000024', v_rest_id, v_cat_beverages, 'Cold-Pressed Valencia & Mint Cooler',
     'Freshly pressed Valencia orange juice with sparkling mineral water, muddled mint, and Himalayan pink salt.',
     195, '/images/bev-iced-latte.jpg', FALSE, FALSE, FALSE, NULL, TRUE, 4, 110,
     '[{"id":"c-24a","label":"No Ice","priceDelta":0}]'::jsonb)
  ON CONFLICT (id) DO NOTHING;
END
$$;
