require("dotenv").config();
const fs = require("fs");
const path = require("path");
const { Client } = require("pg");

function getDatabaseUrl() {
  const envPath = path.join(__dirname, ".env");
  const raw = fs.existsSync(envPath) ? fs.readFileSync(envPath, "utf8") : "";
  const line = raw.split(/\r?\n/).find((item) => item.trim().startsWith("postgresql://"));
  if (line) return line.trim();
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  throw new Error("No Supabase PostgreSQL connection string found");
}

async function migrate() {
  const client = new Client({ connectionString: getDatabaseUrl(), ssl: { rejectUnauthorized: false } });
  await client.connect();
  await client.query(`
    create table if not exists public.store_settings (
      id smallint primary key default 1,
      name text not null,
      payment jsonb not null default '{}'::jsonb,
      music_url text not null default '',
      delivery_fee numeric(12,2) not null default 100,
      updated_at timestamptz not null default now(),
      constraint single_store_settings check (id = 1)
    );

    alter table public.store_settings add column if not exists music_url text not null default '';

    create table if not exists public.categories (
      id bigint generated always as identity primary key,
      name text not null unique,
      sort_order integer not null default 0,
      created_at timestamptz not null default now()
    );

    create table if not exists public.products (
      id bigint primary key,
      name text not null,
      category text not null,
      price numeric(12,2) not null check (price >= 0),
      cost numeric(12,2) not null default 0 check (cost >= 0),
      colours text not null default '',
      description text not null default '',
      delivery_days text not null default '5-10 working days',
      stock text not null default 'Available',
      images jsonb not null default '[]'::jsonb,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );

    create table if not exists public.orders (
      id bigint generated always as identity primary key,
      number text not null unique,
      customer jsonb not null,
      items jsonb not null,
      subtotal numeric(12,2) not null,
      delivery_fee numeric(12,2) not null,
      total numeric(12,2) not null,
      payment_method text not null,
      status text not null default 'new',
      created_at timestamptz not null default now()
    );

    create table if not exists public.app_admins (
      user_id uuid primary key,
      email text not null,
      created_at timestamptz not null default now()
    );

    create index if not exists products_category_idx on public.products(category);
    create index if not exists products_stock_idx on public.products(stock);
    create index if not exists orders_created_idx on public.orders(created_at desc);

    alter table public.store_settings enable row level security;
    alter table public.categories enable row level security;
    alter table public.products enable row level security;
    alter table public.orders enable row level security;
    alter table public.app_admins enable row level security;

    drop policy if exists "public read store" on public.store_settings;
    create policy "public read store" on public.store_settings for select using (true);
    drop policy if exists "public read categories" on public.categories;
    create policy "public read categories" on public.categories for select using (true);
    drop policy if exists "public read products" on public.products;
    create policy "public read products" on public.products for select using (stock <> 'Hidden');

    insert into public.store_settings (id, name)
    values (1, 'VVS')
    on conflict (id) do nothing;

    insert into public.categories (name, sort_order)
    values ('Bags', 0), ('Shoes', 1), ('Clothing', 2), ('Thrifting Clothes', 3), ('Home', 4)
    on conflict (name) do update set sort_order = excluded.sort_order;

    insert into public.products
      (id,name,category,price,cost,colours,description,delivery_days,stock,images)
    values
      (0,'Slouch leather tote','Bags',1450,0,'Black, Cream, Sage','Sample description. Edit this in Store admin.','5-10 working days','Available','[]'),
      (1,'Canvas weekender','Bags',980,0,'Black, Cream, Sage','Sample description. Edit this in Store admin.','5-10 working days','Available','[]'),
      (2,'Lace-up derby','Shoes',1200,0,'Black, Cream, Sage','Sample description. Edit this in Store admin.','5-10 working days','Available','[]'),
      (3,'Everyday sneaker','Shoes',850,0,'Black, Cream, Sage','Sample description. Edit this in Store admin.','5-10 working days','Available','[]'),
      (4,'Relaxed blazer','Thrifting Clothes',1600,0,'Black, Cream, Sage','Pre-loved statement piece. Edit this in Store admin.','5-10 working days','Available','[]'),
      (5,'Knit polo','Thrifting Clothes',640,0,'Black, Cream, Sage','Curated pre-loved knit. Edit this in Store admin.','5-10 working days','Available','[]'),
      (6,'Curve armchair','Home',3900,0,'Black, Cream, Sage','Sample description. Edit this in Store admin.','5-10 working days','Available','[]'),
      (7,'Lounge chair','Home',2750,0,'Black, Cream, Sage','Sample description. Edit this in Store admin.','5-10 working days','Available','[]')
    on conflict (id) do update set
      name=excluded.name,
      category=excluded.category,
      price=excluded.price,
      colours=excluded.colours,
      description=excluded.description,
      delivery_days=excluded.delivery_days,
      stock=excluded.stock;

    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('vvs-products', 'vvs-products', true, 20971520, array['image/jpeg','image/png','image/webp','audio/mpeg','audio/mp4','audio/ogg','audio/wav'])
    on conflict (id) do update set
      public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
  `);
  await client.end();
  console.log("Database schema and vvs-products bucket are ready.");
}

migrate().catch((error) => {
  console.error(error);
  process.exit(1);
});
