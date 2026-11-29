# frozen_string_literal: true

require "json"
require "jekyll"
require "pathname"
require "set"
require "stringio"
require "zlib"
require "fileutils"

source, destination, plan_path = ARGV
abort "Usage: bundle exec ruby scripts/render-studio-routes.rb <source> <destination> <route plan>" unless plan_path

plan = JSON.parse(File.read(plan_path, encoding: "UTF-8"))
selection = plan.fetch("routes")

Jekyll::PluginManager.require_from_bundler
site = Jekyll::Site.new(Jekyll.configuration(
  "source" => File.expand_path(source),
  "destination" => File.expand_path(destination),
  "config" => File.join(File.expand_path(source), "_config.yml"),
  "studio_shared_browser_data" => true,
  "disable_disk_cache" => true
))
site.read
products = JSON.parse(File.read(plan.fetch("products"), encoding: "UTF-8"))
collection = site.collections.fetch("products")
products.fetch("georgian").each do |data|
  product = Jekyll::Document.new(File.join(site.source, "_products", data.fetch("product_id") + ".md"),
                                 site: site, collection: collection)
  product.content = ""
  product.merge_data!(data)
  product.send(:read_post_data)
  collection.docs << product
end
collection.docs.sort!
products.fetch("localized").each do |data|
  product = Jekyll::PageWithoutAFile.new(site, site.source, "_pages/generated-storefront", data.fetch("filename"))
  product.data.merge!(data.fetch("data"))
  product.content = ""
  site.pages << product
end
def storefront_route(url)
  url.sub(%r{(^|/)index\.html$}, '\1').sub(%r{^(/(?:(?:ru|en)/)?info/.+)\.html$}, '\1')
end

def compress_storefront_html(html, route)
  [Zlib::DEFAULT_COMPRESSION, Zlib::BEST_SPEED].each do |level|
    buffer = StringIO.new("".b)
    Zlib::GzipWriter.wrap(buffer, level) do |gzip|
      gzip.mtime = 0
      gzip.write(html)
    end
    packed = buffer.string
    Zlib.gunzip(packed)
    return packed
  rescue Zlib::Error => error
    warn "Retrying gzip for #{route}: #{error.message}" if level == Zlib::DEFAULT_COMPRESSION
  end
  abort "Cannot prepare valid gzip for #{route}"
end

# Category lists use one stable order for both full and incremental builds.
browse_size = plan.fetch("browse_size")
browse_groups = plan.fetch("category_browse")
georgian_cards = collection.docs.to_h { |product| [product.data["product_id"], product.to_liquid] }
browse_pages = []
site.pages.select { |page| page.data["listing_mode"] == "category" }.each do |page|
  route = storefront_route(page.url)
  canonical = page.data["canonical_path"] || route
  category_key = "/category/"
  category_key += page.data["listing_category"] + "/" if page.data["listing_category"]
  category_key += page.data["listing_subcategory"] + "/" if page.data["listing_subcategory"]
  ids = browse_groups.fetch(category_key, [])
  page_count = [(ids.size.to_f / browse_size).ceil, 1].max
  page.data["studio_category_products"] = ids.first(browse_size).filter_map { |id| georgian_cards[id] }
  page.data["studio_category_browse_path"] = canonical
  page.data["studio_category_page"] = 1
  page.data["studio_category_pages"] = page_count
  next unless canonical == route

  (2..page_count).each do |number|
    child = Jekyll::PageWithoutAFile.new(site, site.source, "_pages/generated-storefront", "browse-#{browse_pages.size}.html")
    child.content = page.content
    child.data.merge!(page.data)
    child.data.merge!(
      "permalink" => "#{route}_browse/#{number}/",
      "canonical_path" => canonical, "sitemap" => false, "robots" => "noindex,follow",
      "studio_category_products" => ids.slice((number - 1) * browse_size, browse_size).filter_map { |id| georgian_cards[id] },
      "studio_category_page" => number
    )
    browse_pages << child
  end
end
site.pages.concat(browse_pages)
site.generate

static_content = site.static_files.select do |file|
  file.url.match?(%r{^/(?:llms(?:-full)?\.txt|robots\.txt|assets/documents/withdrawal-form(?:\.(?:ru|en))?\.txt)$})
end
documents = site.pages + site.collections.values.select(&:write?).flat_map(&:docs) + static_content
by_route = documents.to_h { |document| [storefront_route(document.url), document] }
requested = selection&.uniq || by_route.keys.select do |route|
  route.match?(%r{^/(?:$|(?:ru|en)/$|(?:(?:ru|en)/)?(?:product|category|search|info|blog)/|(?:assets/documents/)?[^/]+\.(?:xml|txt)$|(?:(?:ru|en)/)?404\.html$)})
end
abort "Provide at least one storefront route" if requested.empty?
missing = requested.reject { |route| by_route.key?(route) }
unknown = missing.reject { |route| route.match?(%r{^/(?:ru|en)/product/[a-zA-Z0-9_-]+/$}) }
abort "Unknown storefront routes: #{unknown.join(', ')}" unless unknown.empty?
requested -= missing
requested_routes = requested.to_set

# Build the card lookups once. Liquid would otherwise scan the whole product
# collection for every popular item and related shelf on every product page.
products_by_id = {}
products_by_sku = {}
products_by_category = Hash.new { |hash, key| hash[key] = [] }
products_by_subcategory = Hash.new { |hash, key| hash[key] = [] }
site.collections.fetch("products").docs.each do |product|
  card = product.to_liquid
  products_by_id[product.data["product_id"]] ||= card
  products_by_sku[product.data["sku"]] ||= card
  next unless product.data["stockStatus"] == "in_stock"

  Array(product.data["categories"]).each { |id| products_by_category[id] << card }
  Array(product.data["subcategories"]).each { |id| products_by_subcategory[id] << card }
end
site.data["studio_render"] = { "products" => products_by_id, "skus" => products_by_sku }
requested.each do |route|
  page = by_route.fetch(route)
  next unless page.respond_to?(:data) && page.data["layout"] == "product"

  id = page.data["product_id"]
  category = Array(page.data["categories"]).first
  subcategory = Array(page.data["subcategories"]).first
  subcategory_cards = products_by_subcategory[subcategory].first(13)
  category_cards = products_by_category[category].first(13)
  page.data["studio_related_subcategory"] = subcategory_cards.reject { |card| card["product_id"] == id }.first(12)
  page.data["studio_related_category"] = category_cards.reject { |card| card["product_id"] == id }.first(12)
end

canonical_link = Liquid::Template.parse("{{ canonical | absolute_url }}")
inventory = by_route.map do |route, document|
  data = document.respond_to?(:data) ? document.data : {}
  canonical = data["canonical_path"] || document.url
  file = Pathname.new(document.destination(site.dest)).relative_path_from(Pathname.new(site.dest)).to_s
  {
    "route" => route,
    "canonical" => canonical,
    "canonicalUrl" => file.end_with?(".html") ? canonical_link.render!({ "canonical" => canonical }, registers: { site: site }) : nil,
    "locale" => data["storefront_locale"] || data["blog_locale"] || "ka",
    "noindex" => data["robots"].to_s.match?(/\bnoindex\b/i),
    "file" => file,
    "selected" => requested_routes.include?(route)
  }
end

payload = site.site_payload
price_products = plan.fetch("price_products", []).to_set
inventory_by_route = inventory.to_h { |entry| [entry.fetch("route"), entry] } unless price_products.empty?
Jekyll::Hooks.trigger :site, :pre_render, site, payload
requested.each do |route|
  document = by_route.fetch(route)
  if document.respond_to?(:renderer)
    document.renderer.payload = payload
    document.output = document.renderer.run
    document.trigger_hooks(:post_render)
  end
  target = document.destination(site.dest)
  if inventory_by_route && target.end_with?(".html") && document.respond_to?(:renderer)
    ids = document.output.scan(/\bdata-product-id="([a-zA-Z0-9_-]+)"/).flatten
    ids << document.data["product_id"]
    selected_ids = ids.select { |id| price_products.include?(id) }.uniq
    inventory_by_route.fetch(route)["priceProducts"] = selected_ids unless selected_ids.empty?
  end
  if plan["compressed_html"] && target.end_with?(".html") && document.respond_to?(:renderer)
    FileUtils.mkdir_p(File.dirname(target))
    File.binwrite(target + ".gz", compress_storefront_html(document.output, route))
    document.output = nil
  else
    document.write(site.dest)
  end
end
Jekyll::Hooks.trigger :site, :post_render, site, payload

File.write(plan.fetch("inventory"), JSON.generate(inventory), encoding: "UTF-8")
puts "Rendered #{requested.length} selected storefront routes."
