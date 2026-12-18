
/* =========================================================
   SRTA. CHIC — SCRIPT PRINCIPAL
========================================================= */

/* 1. CONFIGURAÇÃO DO SUPABASE */

const SUPABASE_URL = "https://zentybajdtrctqfinudc.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_0uLVqzKFHplVv1LZq4gesA_bGOetVRa";

let supabaseClient = null;

if (
    typeof window.supabase !== "undefined" &&
    SUPABASE_URL.startsWith("https://") &&
    !SUPABASE_URL.includes("COLE_AQUI") &&
    !SUPABASE_ANON_KEY.includes("COLE_AQUI")
) {
    supabaseClient = window.supabase.createClient(
        SUPABASE_URL,
        SUPABASE_ANON_KEY
    );
}

/* 2. CONFIGURAÇÕES DA LOJA */

const STORE_NAME = "Srta. Chic — Coisas da Tata";
const WHATSAPP_NUMBER = "558199654273";
const PRODUCTS_TABLE = "products";
const PRODUCT_IMAGES_TABLE = "product_images";
const CURRENCY_LOCALE = "pt-BR";
const CURRENCY_CODE = "BRL";

/* 3. ESTADO DA APLICAÇÃO */

let allProducts = [];
let filteredProducts = [];
let cart = [];
let selectedCategory = "Todos";
let selectedProduct = null;
let selectedProductImages = [];
let selectedProductImageIndex = 0;

/* Frete (SuperFrete) */
const SHIPPING_ENDPOINT = "/api/frete";
let shippingCep = "";
let shippingQuotes = [];
let selectedShipping = null;
let shippingRequestId = 0;

/* 4. ELEMENTOS DO HTML */

const elements = {
    header: document.getElementById("siteHeader"),
    mainNav: document.getElementById("mainNav"),
    menuToggle: document.getElementById("menuToggle"),
    openCartButton: document.getElementById("openCartButton"),
    closeCartButton: document.getElementById("closeCartButton"),
    cartCount: document.getElementById("cartCount"),
    cartOverlay: document.getElementById("cartOverlay"),
    cartDrawer: document.getElementById("cartDrawer"),
    cartItems: document.getElementById("cartItems"),
    cartSubtotal: document.getElementById("cartSubtotal"),
    checkoutButton: document.getElementById("checkoutButton"),
    cartShipping: document.getElementById("cartShipping"),
    cartTotal: document.getElementById("cartTotal"),
    shippingCep: document.getElementById("shippingCep"),
    shippingButton: document.getElementById("shippingButton"),
    shippingMessage: document.getElementById("shippingMessage"),
    shippingOptions: document.getElementById("shippingOptions"),
    productGrid: document.getElementById("productGrid"),
    catalogStatus: document.getElementById("catalogStatus"),
    emptyCatalog: document.getElementById("emptyCatalog"),
    productSearch: document.getElementById("productSearch"),
    productSort: document.getElementById("productSort"),
    productModal: document.getElementById("productModal"),
    modalClose: document.getElementById("closeProductModal"),
    modalContent: document.getElementById("productModalContent")
};

/* 5. FUNÇÕES AUXILIARES */

function elementExists(element) {
    return element !== null && element !== undefined;
}

function formatPrice(value) {
    const number = Number(value) || 0;

    return new Intl.NumberFormat(CURRENCY_LOCALE, {
        style: "currency",
        currency: CURRENCY_CODE
    }).format(number);
}

function escapeHTML(value) {
    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

function setCatalogStatus(message) {
    if (elementExists(elements.catalogStatus)) {
        elements.catalogStatus.textContent = message;
    }
}

function saveCart() {
    resetShipping(); // FRETE: o carrinho mudou, o frete precisa ser recalculado

    try {
        localStorage.setItem("srtaChicCart", JSON.stringify(cart));
    } catch (error) {
        console.warn("Não foi possível salvar o carrinho.", error);
    }
}

function loadCart() {
    try {
        const savedCart = localStorage.getItem("srtaChicCart");

        if (!savedCart) {
            cart = [];
            return;
        }

        const parsedCart = JSON.parse(savedCart);
        cart = Array.isArray(parsedCart) ? parsedCart : [];

    } catch (error) {
        console.warn("Não foi possível carregar o carrinho.", error);
        cart = [];
    }
}

function getProductImageURL(imageValue) {
    const image = String(imageValue ?? "").trim();

    if (!image) return "";

    if (
        image.startsWith("http://") ||
        image.startsWith("https://") ||
        image.startsWith("data:")
    ) {
        return image;
    }

    if (!SUPABASE_URL.startsWith("https://")) return "";

    const cleanPath = image.replace(/^\/+/, "");

    return `${SUPABASE_URL}/storage/v1/object/public/product-images/${cleanPath}`;
}

function getPlaceholderImage() {
    return `
        <div style="
            display:flex;
            align-items:center;
            justify-content:center;
            width:100%;
            height:100%;
            min-height:180px;
            background:#eee1d4;
            color:#79503b;
            font-size:45px;
        ">
            <i class="fa-solid fa-bag-shopping"></i>
        </div>
    `;
}

/* 6. SUPABASE — CARREGAR PRODUTOS */

async function loadProducts(silent = false) {
    if (!supabaseClient) {
        setCatalogStatus("Configure a conexão com o Supabase.");
        renderProducts([]);
        return;
    }

    if (!silent) setCatalogStatus("Carregando produtos com fotos...");

    try {
        const { data: products, error: productsError } =
            await supabaseClient
                .from(PRODUCTS_TABLE)
                .select("*")
                .eq("active", true)
                .order("created_at", { ascending: false });

        if (productsError) throw productsError;

        const productList = Array.isArray(products) ? products : [];

        if (productList.length === 0) {
            allProducts = [];
            filteredProducts = [];
            renderCategoryButtons();
            renderProducts([]);
            setCatalogStatus("Nenhum produto ativo encontrado.");
            return;
        }

        const { data: imageRowsData, error: imagesError } =
            await supabaseClient
                .from(PRODUCT_IMAGES_TABLE)
                .select("product_id, image_url, position")
                .order("position", { ascending: true });

        if (imagesError) throw imagesError;

        const imageRows = Array.isArray(imageRowsData)
            ? imageRowsData
            : [];

        const imagesByProduct = new Map();

        imageRows.forEach(image => {
            const productId = String(image.product_id ?? "").trim();
            const imageURL = String(image.image_url ?? "").trim();

            if (!productId || !imageURL) return;

            if (!imagesByProduct.has(productId)) {
                imagesByProduct.set(productId, []);
            }

            imagesByProduct.get(productId).push(image);
        });

        allProducts = productList
            .map(product => {
                const images =
                    imagesByProduct.get(String(product.id)) || [];

                const validImages = images
                    .map(image => ({
                        ...image,
                        image_url: String(image.image_url ?? "").trim()
                    }))
                    .filter(image => Boolean(image.image_url));

                return {
                    ...product,
                    images: validImages,
                    image_url: validImages[0]?.image_url || ""
                };
            })
            ;

        allProducts = hideSoldOutModels(
            shareGroupImages(allProducts)
                .filter(product => product.images.length > 0)
        );

        reconcileCartWithStock();

        filteredProducts = [...allProducts];

        renderCategoryButtons();
        applyFilters();

        setCatalogStatus(
            allProducts.length > 0
                ? `${allProducts.length} produto(s) com fotos disponíveis`
                : "Nenhum produto ativo com foto cadastrada foi encontrado."
        );

    } catch (error) {
        console.error("Erro ao carregar produtos e fotos:", error);

        // Numa atualização automática, se der erro, mantém o que já está na tela.
        if (silent) return;

        allProducts = [];
        filteredProducts = [];

        renderCategoryButtons();
        renderProducts([]);

        setCatalogStatus(
            "Não foi possível carregar as fotos. Verifique a permissão de leitura da tabela product_images no Supabase."
        );
    }
}

/* 7. CATEGORIAS */

function getCategories() {
    const categories = allProducts
        .map(product => String(product.category ?? "").trim())
        .filter(Boolean);

    return ["Todos", ...new Set(categories)];
}

function renderCategoryButtons() {
    const categoryButtons = document.querySelectorAll("[data-category]");

    if (!categoryButtons.length) return;

    const categories = getCategories();

    categoryButtons.forEach(button => {
        const category = button.dataset.category;

        if (!categories.includes(category)) {
            button.style.display = "none";
        } else {
            button.style.display = "";
        }

        button.classList.toggle(
            "active",
            category === selectedCategory
        );
    });
}

function selectCategory(category) {
    selectedCategory = category;
    renderCategoryButtons();
    applyFilters();
}

/* 8. FILTROS E PESQUISA */

function applyFilters() {
    const searchTerm = elementExists(elements.productSearch)
        ? elements.productSearch.value.trim().toLowerCase()
        : "";

    filteredProducts = allProducts.filter(product => {
        const name = String(product.name ?? "").toLowerCase();

        const description = String(
            product.description ?? ""
        ).toLowerCase();

        const category = String(
            product.category ?? ""
        ).toLowerCase();

        const matchesSearch =
            !searchTerm ||
            name.includes(searchTerm) ||
            description.includes(searchTerm) ||
            category.includes(searchTerm);

        const matchesCategory =
            selectedCategory === "Todos" ||
            String(product.category ?? "") === selectedCategory;

        return matchesSearch && matchesCategory;
    });

    sortProducts();
    renderProducts(filteredProducts);
}

function sortProducts() {
    if (!elementExists(elements.productSort)) return;

    const sortValue = elements.productSort.value;

    if (sortValue === "price-asc") {
        filteredProducts.sort(
            (a, b) => Number(a.price) - Number(b.price)
        );
    }

    if (sortValue === "price-desc") {
        filteredProducts.sort(
            (a, b) => Number(b.price) - Number(a.price)
        );
    }

    if (sortValue === "name-asc") {
        filteredProducts.sort((a, b) =>
            String(a.name ?? "").localeCompare(
                String(b.name ?? ""),
                "pt-BR"
            )
        );
    }
}

/* 9. RENDERIZAÇÃO DOS PRODUTOS */

function renderProducts(products) {
    if (!elementExists(elements.productGrid)) return;

    if (!products.length) {
        elements.productGrid.innerHTML = "";

        if (elementExists(elements.emptyCatalog)) {
            elements.emptyCatalog.classList.remove("hidden");
        }

        return;
    }

    if (elementExists(elements.emptyCatalog)) {
        elements.emptyCatalog.classList.add("hidden");
    }

    elements.productGrid.innerHTML = groupProducts(products)
        .map(group => createGroupCard(group))
        .join("");
}

function createProductCard(product) {
    const id = escapeHTML(product.id);
    const name = escapeHTML(product.name);

    const description = escapeHTML(
        product.description || "Confira os detalhes deste produto."
    );

    const category = escapeHTML(product.category || "Produto");
    const badge = escapeHTML(product.badge || "");
    const price = formatPrice(product.price);
    const stock = Number(product.stock) || 0;
    const imageURL = getProductImageURL(product.image_url);
    const hasImage = Boolean(imageURL);

    const imageHTML = hasImage
        ? `
            <img
                src="${escapeHTML(imageURL)}"
                alt="${name}"
                class="product-image"
                loading="lazy"
                onerror="this.style.display='none'; this.nextElementSibling.style.display='flex';"
            >
            <div style="
                display:none;
                align-items:center;
                justify-content:center;
                width:100%;
                height:100%;
                min-height:180px;
                background:#eee1d4;
                color:#79503b;
                font-size:45px;
            ">
                <i class="fa-solid fa-bag-shopping"></i>
            </div>
        `
        : getPlaceholderImage();

    const badgeHTML = badge
        ? `<span class="product-badge">${badge}</span>`
        : "";

    const stockHTML = stock > 0
        ? `<div class="product-stock">Disponível: ${stock} unidade(s)</div>`
        : `<div class="product-stock low">Produto esgotado</div>`;

    const disabledAttribute = stock <= 0 ? "disabled" : "";

    return `
        <article class="product-card" data-product-id="${id}">
            <div
                class="product-image-wrapper"
                data-open-product="${id}"
                role="button"
                tabindex="0"
                aria-label="Ver detalhes de ${name}"
            >
                ${badgeHTML}
                ${imageHTML}
            </div>

            <div class="product-info">
                <div class="product-category">${category}</div>
                <h3 class="product-name">${name}</h3>
                <p class="product-description">${description}</p>

                <div class="product-bottom">
                    <span class="product-price">${price}</span>

                    <button
                        type="button"
                        class="product-add"
                        data-add-product="${id}"
                        aria-label="Adicionar ${name} ao carrinho"
                        ${disabledAttribute}
                    >
                        <i class="fa-solid fa-plus"></i>
                    </button>
                </div>

                ${stockHTML}
            </div>
        </article>
    `;
}

/* 9.1 GRADE (MODELO > COR > TAMANHO) */

const SIZE_ORDER = ["PP", "P", "M", "G", "GG", "XG", "XGG", "U", "UNICO", "ÚNICO"];
const groupSelection = {};
let currentGroups = new Map();

function modelKey(product) {
    const model = String(product.model_code ?? "").trim();
    return model ? `m${model}` : `p${product.id}`;
}

function colorKey(value) {
    return String(value ?? "").trim().toUpperCase();
}

function sizeRank(size) {
    const text = String(size ?? "").trim().toUpperCase();
    const index = SIZE_ORDER.indexOf(text);
    if (index >= 0) return index;
    const number = Number(text.replace(",", "."));
    if (Number.isFinite(number)) return 100 + number;
    return 1000;
}

function variantLabel(product) {
    const extra = [product.color, product.size]
        .map(value => String(value ?? "").trim())
        .filter(Boolean)
        .join(" / ");
    return extra ? `${product.name} (${extra})` : String(product.name ?? "");
}

/* As fotos de uma cor valem para todos os tamanhos dessa cor. */
function shareGroupImages(list) {
    const byColor = new Map();

    list.forEach(product => {
        const model = String(product.model_code ?? "").trim();
        if (!model || !product.images.length) return;
        const key = `${model}|${colorKey(product.color)}`;
        if (!byColor.has(key)) byColor.set(key, product.images);
    });

    return list.map(product => {
        if (product.images.length) return product;
        const model = String(product.model_code ?? "").trim();
        if (!model) return product;
        const shared = byColor.get(`${model}|${colorKey(product.color)}`);
        if (!shared) return product;
        return { ...product, images: shared, image_url: shared[0].image_url };
    });
}

/* Esconde modelos em que TODOS os tamanhos/cores estão zerados. */
function hideSoldOutModels(list) {
    const totals = new Map();
    list.forEach(product => {
        const key = modelKey(product);
        totals.set(key, (totals.get(key) || 0) + (Number(product.stock) || 0));
    });
    return list.filter(product => totals.get(modelKey(product)) > 0);
}

/* Ajusta o carrinho ao estoque atual (ex.: outra cliente comprou antes). */
function reconcileCartWithStock() {
    let changed = false;
    const next = [];

    cart.forEach(item => {
        const product = findProductById(item.id);
        const stock = product ? Number(product.stock) || 0 : 0;

        if (stock <= 0) { changed = true; return; }

        if (Number(item.quantity) > stock) {
            item.quantity = stock;
            changed = true;
        }
        item.stock = stock;
        next.push(item);
    });

    if (changed) {
        cart = next;
        saveCart();
        renderCart();
        showTemporaryMessage("O estoque mudou e o carrinho foi ajustado.");
    }
}

/* Atualiza o estoque sozinho (ao voltar para a aba e a cada 60 s). */
let stockRefreshing = false;

async function refreshStockSilently() {
    if (stockRefreshing) return;
    if (document.body.classList.contains("modal-open")) return;
    if (typeof checkoutSubmitting !== "undefined" && checkoutSubmitting) return;

    stockRefreshing = true;
    try {
        await loadProducts(true);
    } finally {
        stockRefreshing = false;
    }
}

function setupStockAutoRefresh() {
    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") refreshStockSilently();
    });
    window.addEventListener("pageshow", event => {
        if (event.persisted) refreshStockSilently();
    });
    setInterval(() => {
        if (document.visibilityState === "visible") refreshStockSilently();
    }, 60000);
}

function groupProducts(products) {
    const map = new Map();

    products.forEach(product => {
        const key = modelKey(product);
        if (!map.has(key)) {
            map.set(key, {
                key,
                name: product.name,
                category: product.category,
                description: product.description,
                badge: product.badge,
                variants: []
            });
        }
        map.get(key).variants.push(product);
    });

    map.forEach(group => {
        group.variants.sort((a, b) => sizeRank(a.size) - sizeRank(b.size));
    });

    currentGroups = map;
    return [...map.values()];
}

function resolveGroupSelection(group) {
    const inStock = variant => (Number(variant.stock) || 0) > 0;
    const saved = groupSelection[group.key] || {};

    const colors = [];
    group.variants.forEach(variant => {
        const color = String(variant.color ?? "").trim();
        if (!colors.includes(color)) colors.push(color);
    });

    let color = colors.includes(saved.color) ? saved.color : null;
    if (color === null) {
        const withStock = group.variants.find(inStock);
        color = withStock ? String(withStock.color ?? "").trim() : colors[0];
    }

    const inColor = group.variants.filter(
        variant => String(variant.color ?? "").trim() === color
    );

    let variant = inColor.find(
        item => String(item.id) === String(saved.variantId)
    );
    if (!variant) variant = inColor.find(inStock) || inColor[0];

    return { colors, color, inColor, variant };
}

function createGroupCard(group) {
    const { colors, color, inColor, variant } = resolveGroupSelection(group);

    const key = escapeHTML(group.key);
    const id = escapeHTML(variant.id);
    const name = escapeHTML(group.name);
    const description = escapeHTML(
        group.description || "Confira os detalhes deste produto."
    );
    const category = escapeHTML(group.category || "Produto");
    const badge = escapeHTML(group.badge || "");
    const price = formatPrice(variant.price);
    const stock = Number(variant.stock) || 0;
    const imageURL = getProductImageURL(variant.image_url);

    const imageHTML = imageURL
        ? `
            <img
                src="${escapeHTML(imageURL)}"
                alt="${name}"
                class="product-image"
                loading="lazy"
                onerror="this.style.display='none'; this.nextElementSibling.style.display='flex';"
            >
            <div style="display:none;align-items:center;justify-content:center;width:100%;height:100%;min-height:180px;background:#eee1d4;color:#79503b;font-size:45px;">
                <i class="fa-solid fa-bag-shopping"></i>
            </div>
        `
        : getPlaceholderImage();

    const badgeHTML = badge
        ? `<span class="product-badge">${badge}</span>`
        : "";

    const colorsHTML = colors.some(Boolean)
        ? `
            <div class="grade-row" aria-label="Cores">
                ${colors.filter(Boolean).map(item => {
                    const colorStock = group.variants
                        .filter(v => String(v.color ?? "").trim() === item)
                        .reduce((sum, v) => sum + (Number(v.stock) || 0), 0);
                    return `
                    <button
                        type="button"
                        class="grade-chip ${item === color ? "active" : ""}"
                        data-pick-color="${escapeHTML(item)}"
                        data-group="${key}"
                    >${escapeHTML(item)}${colorStock <= 0 ? ' <span class="grade-qty">esgotado</span>' : ""}</button>
                `;
                }).join("")}
            </div>
        `
        : "";

    const sizesHTML = inColor.some(item => String(item.size ?? "").trim())
        ? `
            <div class="grade-row" aria-label="Tamanhos">
                ${inColor.map(item => {
                    const itemStock = Number(item.stock) || 0;
                    const available = itemStock > 0;
                    const active = String(item.id) === String(variant.id);
                    return `
                        <button
                            type="button"
                            class="grade-chip grade-size ${active ? "active" : ""}"
                            data-pick-size="${escapeHTML(item.id)}"
                            data-group="${key}"
                            ${available ? "" : "disabled"}
                            title="${available ? itemStock + " unidade(s) disponível(is)" : "Esgotado"}"
                        >${escapeHTML(String(item.size ?? "").trim() || "Único")}<span class="grade-qty">${available ? itemStock : "esgotado"}</span></button>
                    `;
                }).join("")}
            </div>
        `
        : "";

    const sizeText = String(variant.size ?? "").trim()
        ? ` (tamanho ${escapeHTML(String(variant.size).trim())})`
        : "";
    const stockHTML = stock <= 0
        ? `<div class="product-stock low">Esgotado${sizeText}</div>`
        : stock <= 3
            ? `<div class="product-stock low">Restam só ${stock} unidade(s)${sizeText}</div>`
            : `<div class="product-stock">Disponível: ${stock} unidade(s)${sizeText}</div>`;

    return `
        <article class="product-card" data-product-id="${id}" data-group-key="${key}">
            <div
                class="product-image-wrapper"
                data-open-product="${id}"
                role="button"
                tabindex="0"
                aria-label="Ver detalhes de ${name}"
            >
                ${badgeHTML}
                ${imageHTML}
            </div>

            <div class="product-info">
                <div class="product-category">${category}</div>
                <h3 class="product-name">${name}</h3>
                <p class="product-description">${description}</p>

                ${colorsHTML}
                ${sizesHTML}

                <div class="product-bottom">
                    <span class="product-price">${price}</span>

                    <button
                        type="button"
                        class="product-add"
                        data-add-product="${id}"
                        aria-label="Adicionar ${name} ao carrinho"
                        ${stock <= 0 ? "disabled" : ""}
                    >
                        <i class="fa-solid fa-plus"></i>
                    </button>
                </div>

                ${stockHTML}
            </div>
        </article>
    `;
}

function refreshGroupCard(groupKey) {
    const group = currentGroups.get(groupKey);
    if (!group) return;

    const cards = document.querySelectorAll("[data-group-key]");
    cards.forEach(card => {
        if (card.dataset.groupKey === groupKey) {
            card.outerHTML = createGroupCard(group);
        }
    });
}

function pickGroupColor(groupKey, color) {
    groupSelection[groupKey] = { color, variantId: null };
    refreshGroupCard(groupKey);
}

function pickGroupSize(groupKey, variantId) {
    const group = currentGroups.get(groupKey);
    if (!group) return;
    const variant = group.variants.find(
        item => String(item.id) === String(variantId)
    );
    if (!variant) return;
    groupSelection[groupKey] = {
        color: String(variant.color ?? "").trim(),
        variantId: variant.id
    };
    refreshGroupCard(groupKey);
}

/* 10. BUSCAR PRODUTO PELO ID */

function findProductById(productId) {
    return allProducts.find(
        product => String(product.id) === String(productId)
    );
}

/* 11. CARRINHO */

function getCartQuantity() {
    return cart.reduce(
        (total, item) => total + Number(item.quantity),
        0
    );
}

function getCartTotal() {
    return cart.reduce(
        (total, item) =>
            total + (
                Number(item.price) * Number(item.quantity)
            ),
        0
    );
}

function addToCart(productId, quantity = 1) {
    const product = findProductById(productId);

    if (!product) return;

    const stock = Number(product.stock) || 0;

    if (stock <= 0) {
        alert("Este produto está esgotado.");
        return;
    }

    const existingItem = cart.find(
        item => String(item.id) === String(product.id)
    );

    if (existingItem) {
        const newQuantity =
            Number(existingItem.quantity) + Number(quantity);

        if (newQuantity > stock) {
            alert(
                `Você pode adicionar no máximo ${stock} unidade(s) deste produto.`
            );
            return;
        }

        existingItem.quantity = newQuantity;

    } else {
        cart.push({
            id: product.id,
            name: variantLabel(product),
            price: Number(product.price) || 0,
            quantity: Math.min(quantity, stock),
            image_url: product.image_url || "",
            stock: stock
        });
    }

    saveCart();
    renderCart();
    openCart();

    showTemporaryMessage("Produto adicionado ao carrinho!");
}

function removeFromCart(productId) {
    cart = cart.filter(
        item => String(item.id) !== String(productId)
    );

    saveCart();
    renderCart();
}

function changeCartQuantity(productId, change) {
    const item = cart.find(
        item => String(item.id) === String(productId)
    );

    if (!item) return;

    const product = findProductById(productId);

    const stock = product
        ? Number(product.stock) || 0
        : Number(item.stock) || 0;

    const newQuantity =
        Number(item.quantity) + Number(change);

    if (newQuantity <= 0) {
        removeFromCart(productId);
        return;
    }

    if (newQuantity > stock) {
        alert(
            `Você pode adicionar no máximo ${stock} unidade(s) deste produto.`
        );
        return;
    }

    item.quantity = newQuantity;
    saveCart();
    renderCart();
}

function renderCart() {
    if (elementExists(elements.cartCount)) {
        elements.cartCount.textContent = getCartQuantity();
    }

    if (elementExists(elements.cartSubtotal)) {
        elements.cartSubtotal.textContent = formatPrice(getCartTotal());
    }

    /* FRETE: linhas de frete e total */
    if (elementExists(elements.cartShipping)) {
        elements.cartShipping.textContent = selectedShipping
            ? formatPrice(selectedShipping.price)
            : "A calcular";
    }

    if (elementExists(elements.cartTotal)) {
        elements.cartTotal.textContent =
            formatPrice(getCartTotal() + getShippingPrice());
    }

    if (elementExists(elements.shippingButton)) {
        elements.shippingButton.disabled = !cart.length;
    }

    if (!elementExists(elements.cartItems)) return;

    if (!cart.length) {
        elements.cartItems.innerHTML = `
            <div class="empty-cart">
                <i class="fa-solid fa-bag-shopping"></i>
                <h3>Seu carrinho está vazio</h3>
                <p>Adicione produtos para começar seu pedido.</p>
            </div>
        `;

        if (elementExists(elements.checkoutButton)) {
            elements.checkoutButton.disabled = true;
        }

        return;
    }

    if (elementExists(elements.checkoutButton)) {
        elements.checkoutButton.disabled = false;
    }

    elements.cartItems.innerHTML = cart
        .map(item => createCartItem(item))
        .join("");
}

function createCartItem(item) {
    const imageURL = getProductImageURL(item.image_url);

    const imageHTML = imageURL
        ? `
            <img
                src="${escapeHTML(imageURL)}"
                alt="${escapeHTML(item.name)}"
                class="cart-item-image"
            >
        `
        : `
            <div class="cart-item-image" style="
                display:flex;
                align-items:center;
                justify-content:center;
                color:#79503b;
                font-size:25px;
            ">
                <i class="fa-solid fa-bag-shopping"></i>
            </div>
        `;

    return `
        <div class="cart-item">
            ${imageHTML}

            <div class="cart-item-info">
                <div class="cart-item-name">
                    ${escapeHTML(item.name)}
                </div>

                <div class="cart-item-price">
                    ${formatPrice(item.price)}
                </div>

                <div class="cart-item-quantity">
                    <button
                        type="button"
                        class="quantity-button"
                        data-decrease-item="${escapeHTML(item.id)}"
                        aria-label="Diminuir quantidade"
                    >
                        <i class="fa-solid fa-minus"></i>
                    </button>

                    <span class="quantity-value">${item.quantity}</span>

                    <button
                        type="button"
                        class="quantity-button"
                        data-increase-item="${escapeHTML(item.id)}"
                        aria-label="Aumentar quantidade"
                    >
                        <i class="fa-solid fa-plus"></i>
                    </button>
                </div>
            </div>

            <button
                type="button"
                class="remove-cart-item"
                data-remove-item="${escapeHTML(item.id)}"
                aria-label="Remover ${escapeHTML(item.name)}"
            >
                <i class="fa-solid fa-trash"></i>
            </button>
        </div>
    `;
}

/* 12. ABRIR E FECHAR O CARRINHO */

function openCart() {
    if (elementExists(elements.cartOverlay)) {
        elements.cartOverlay.classList.add("active");
    }

    if (elementExists(elements.cartDrawer)) {
        elements.cartDrawer.classList.add("active");
    }

    document.body.classList.add("cart-open");
}

function closeCart() {
    if (elementExists(elements.cartOverlay)) {
        elements.cartOverlay.classList.remove("active");
    }

    if (elementExists(elements.cartDrawer)) {
        elements.cartDrawer.classList.remove("active");
    }

    document.body.classList.remove("cart-open");
}

/* 13. MODAL DO PRODUTO — GALERIA DE IMAGENS */

async function loadProductImages(product) {
    if (Array.isArray(product.images) && product.images.length) {
        selectedProductImages = product.images
            .map(row => getProductImageURL(row.image_url))
            .filter(Boolean);
        selectedProductImageIndex = 0;
        return;
    }

    let imageRows = [];

    if (supabaseClient) {
        const { data, error } = await supabaseClient
            .from(PRODUCT_IMAGES_TABLE)
            .select("image_url, position")
            .eq("product_id", product.id)
            .order("position", { ascending: true });

        if (error) {
            console.warn(
                "Não foi possível carregar a galeria do produto:",
                error
            );
        } else if (Array.isArray(data)) {
            imageRows = data;
        }
    }

    selectedProductImages = imageRows
        .map(row => getProductImageURL(row.image_url))
        .filter(Boolean);

    const legacyImage = getProductImageURL(product.image_url);

    if (!selectedProductImages.length && legacyImage) {
        selectedProductImages = [legacyImage];
    } else if (
        legacyImage &&
        !selectedProductImages.includes(legacyImage)
    ) {
        selectedProductImages.unshift(legacyImage);
    }

    selectedProductImageIndex = 0;
}

function modalGradeHTML(product) {
    const model = modelKey(product);
    const siblings = allProducts.filter(item => modelKey(item) === model);
    if (siblings.length <= 1) return "";

    const colorOf = item => String(item.color ?? "").trim();
    const currentColor = colorOf(product);

    const colors = [];
    siblings.forEach(item => {
        const c = colorOf(item);
        if (c && !colors.includes(c)) colors.push(c);
    });

    const sizes = siblings
        .filter(item => colorOf(item) === currentColor)
        .sort((a, b) => sizeRank(a.size) - sizeRank(b.size));

    const colorsHTML = colors.length > 1
        ? `<div class="grade-row" aria-label="Cores">${colors.map(c => {
            const target = siblings.find(i => colorOf(i) === c && (Number(i.stock) || 0) > 0)
                || siblings.find(i => colorOf(i) === c);
            return `<button type="button" class="grade-chip ${c === currentColor ? "active" : ""}" data-modal-pick="${escapeHTML(target.id)}">${escapeHTML(c)}</button>`;
        }).join("")}</div>`
        : "";

    const sizesHTML = sizes.some(i => String(i.size ?? "").trim())
        ? `<div class="grade-row" aria-label="Tamanhos">${sizes.map(i => {
            const qty = Number(i.stock) || 0;
            const active = String(i.id) === String(product.id);
            return `<button type="button" class="grade-chip grade-size ${active ? "active" : ""}" data-modal-pick="${escapeHTML(i.id)}" ${qty > 0 ? "" : "disabled"}>${escapeHTML(String(i.size ?? "").trim() || "Único")}<span class="grade-qty">${qty > 0 ? qty : "esgotado"}</span></button>`;
        }).join("")}</div>`
        : "";

    return `<div class="modal-grade">${colorsHTML}${sizesHTML}</div>`;
}

function renderProductGallery() {
    if (!elementExists(elements.modalContent)) return;

    const product = selectedProduct;
    if (!product) return;

    const images = selectedProductImages;
    const hasImages = images.length > 0;

    const currentImage = hasImages
        ? images[selectedProductImageIndex]
        : "";

    const galleryHTML = hasImages
        ? `
            <div class="product-gallery">
                <div class="product-gallery-main">
                    <button
                        type="button"
                        class="gallery-arrow gallery-prev"
                        data-gallery-prev
                        aria-label="Foto anterior"
                        ${images.length <= 1 ? "disabled" : ""}
                    >
                        <i class="fa-solid fa-chevron-left"></i>
                    </button>

                    <img
                        class="product-gallery-image"
                        src="${escapeHTML(currentImage)}"
                        alt="${escapeHTML(product.name || "Imagem do produto")}"
                        data-gallery-zoom
                    >

                    <button
                        type="button"
                        class="gallery-arrow gallery-next"
                        data-gallery-next
                        aria-label="Próxima foto"
                        ${images.length <= 1 ? "disabled" : ""}
                    >
                        <i class="fa-solid fa-chevron-right"></i>
                    </button>

                    <span class="gallery-counter">
                        ${selectedProductImageIndex + 1} / ${images.length}
                    </span>
                </div>

                ${images.length > 1 ? `
                    <div class="product-gallery-thumbnails" aria-label="Miniaturas das fotos">
                        ${images.map((url, index) => `
                            <button
                                type="button"
                                class="gallery-thumb ${index === selectedProductImageIndex ? "active" : ""}"
                                data-gallery-index="${index}"
                                aria-label="Ver foto ${index + 1}"
                            >
                                <img
                                    src="${escapeHTML(url)}"
                                    alt="Miniatura ${index + 1}"
                                    loading="lazy"
                                >
                            </button>
                        `).join("")}
                    </div>
                ` : ""}

                <p class="gallery-hint">
                    <i class="fa-solid fa-magnifying-glass-plus"></i>
                    Clique na foto para ampliar
                </p>
            </div>
        `
        : `
            <div class="product-gallery-empty">
                <i class="fa-solid fa-image"></i>
                <span>Foto não disponível</span>
            </div>
        `;

    elements.modalContent.innerHTML = `
        <div class="product-modal-layout">
            ${galleryHTML}

            <div class="product-modal-details">
                <span class="product-modal-category">
                    ${escapeHTML(product.category || "Produto")}
                </span>

                <h2 class="product-modal-title">
                    ${escapeHTML(variantLabel(product) || "Produto")}
                </h2>

                <p class="product-modal-description">
                    ${escapeHTML(product.description || "Confira os detalhes deste produto.")}
                </p>

                <strong class="product-modal-price">
                    ${formatPrice(product.price)}
                </strong>

                ${modalGradeHTML(product)}

                <div class="product-modal-stock">
                    ${Number(product.stock) > 0
                        ? `Disponível: ${Number(product.stock)} unidade(s)`
                        : "Produto esgotado"}
                </div>

                <button
                    type="button"
                    class="button button-primary button-full product-modal-add"
                    data-modal-add
                    ${Number(product.stock) <= 0 ? "disabled" : ""}
                >
                    ${Number(product.stock) <= 0
                        ? "Produto esgotado"
                        : "Adicionar ao carrinho"}
                </button>
            </div>
        </div>

        <div
            class="gallery-zoom-overlay"
            data-gallery-zoom-overlay
            aria-hidden="true"
        >
            <button
                type="button"
                class="gallery-zoom-close"
                data-gallery-zoom-close
                aria-label="Fechar imagem ampliada"
            >
                <i class="fa-solid fa-xmark"></i>
            </button>

            <img
                src="${escapeHTML(currentImage)}"
                alt="${escapeHTML(product.name || "Imagem ampliada")}"
                data-gallery-zoomed-image
            >
        </div>
    `;
}

function changeProductGalleryImage(nextIndex) {
    if (!selectedProductImages.length) return;

    const total = selectedProductImages.length;

    selectedProductImageIndex = (nextIndex + total) % total;

    renderProductGallery();
}

async function openProductModal(productId) {
    const product = findProductById(productId);

    if (!product || !elementExists(elements.productModal)) return;

    selectedProduct = product;
    selectedProductImages = [];
    selectedProductImageIndex = 0;

    if (elementExists(elements.modalContent)) {
        elements.modalContent.innerHTML = `
            <div class="product-gallery-loading">
                <i class="fa-solid fa-spinner fa-spin"></i>
                <span>Carregando fotos...</span>
            </div>
        `;
    }

    elements.productModal.classList.remove("hidden");
    elements.productModal.classList.add("active");
    document.body.classList.add("modal-open");

    await loadProductImages(product);

    if (
        selectedProduct &&
        String(selectedProduct.id) === String(product.id)
    ) {
        renderProductGallery();
    }
}

function closeProductModal() {
    if (!elementExists(elements.productModal)) return;

    elements.productModal.classList.remove("active");
    elements.productModal.classList.add("hidden");

    document.body.classList.remove("modal-open");

    selectedProduct = null;
    selectedProductImages = [];
    selectedProductImageIndex = 0;
}

/* 13.1 FRETE (SuperFrete) */

function getShippingPrice() {
    return selectedShipping ? Number(selectedShipping.price) || 0 : 0;
}

function formatCepText(cep) {
    const digits = String(cep ?? "").replace(/\D/g, "").slice(0, 8);

    return digits.length > 5
        ? `${digits.slice(0, 5)}-${digits.slice(5)}`
        : digits;
}

function setShippingMessage(message, isError = false) {
    if (!elementExists(elements.shippingMessage)) return;

    elements.shippingMessage.textContent = message;
    elements.shippingMessage.classList.toggle("error", isError);
}

function resetShipping() {
    const hadShipping = shippingQuotes.length > 0;

    shippingRequestId += 1; // ignora respostas de cálculos antigos
    shippingQuotes = [];
    selectedShipping = null;

    if (elementExists(elements.shippingOptions)) {
        elements.shippingOptions.innerHTML = "";
    }

    if (hadShipping) {
        setShippingMessage(
            "O carrinho mudou. Calcule o frete novamente.",
            true
        );
    }
}

function renderShippingOptions() {
    if (!elementExists(elements.shippingOptions)) return;

    elements.shippingOptions.innerHTML = shippingQuotes
        .map((option, index) => {
            const company = option.company
                ? ` · ${escapeHTML(option.company)}`
                : "";

            const days = option.days
                ? `Chega em até ${escapeHTML(option.days)} dia(s) útil(eis)`
                : "Prazo não informado";

            return `
                <label class="shipping-option">
                    <input
                        type="radio"
                        name="shippingOption"
                        value="${index}"
                    >
                    <span class="shipping-option-info">
                        ${escapeHTML(option.label)}${company}
                        <small>${days}</small>
                    </span>
                    <span class="shipping-option-price">
                        ${formatPrice(option.price)}
                    </span>
                </label>
            `;
        })
        .join("");
}

function selectShipping(index) {
    const option = shippingQuotes[index];

    if (!option) return;

    selectedShipping = option;
    renderCart();
}

async function calculateShipping() {
    if (!cart.length) {
        setShippingMessage("Adicione produtos ao carrinho.", true);
        return;
    }

    const cep = elements.shippingCep.value.replace(/\D/g, "");

    if (cep.length !== 8) {
        setShippingMessage("Digite um CEP com 8 números.", true);
        return;
    }

    const requestId = ++shippingRequestId;

    elements.shippingButton.disabled = true;
    shippingQuotes = [];
    selectedShipping = null;
    renderShippingOptions();
    renderCart();
    setShippingMessage("Calculando frete...");

    try {
        const response = await fetch(SHIPPING_ENDPOINT, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                cep,
                itens: cart.map(item => ({
                    id: item.id,
                    quantidade: item.quantity
                }))
            })
        });

        const data = await response.json().catch(() => ({}));

        if (requestId !== shippingRequestId) return; // carrinho mudou

        if (!response.ok) {
            throw new Error(data.error || "Falha ao calcular o frete.");
        }

        const options = Array.isArray(data.options) ? data.options : [];

        if (!options.length) {
            setShippingMessage(
                "Nenhuma opção de entrega para esse CEP.",
                true
            );
            return;
        }

        shippingCep = cep;
        shippingQuotes = options;
        setShippingMessage("Escolha a entrega:");
        renderShippingOptions();

    } catch (error) {
        if (requestId !== shippingRequestId) return;

        console.error("Erro ao calcular frete:", error);

        setShippingMessage(
            "Não foi possível calcular o frete agora. Tente novamente em instantes.",
            true
        );

    } finally {
        if (requestId === shippingRequestId) {
            elements.shippingButton.disabled = !cart.length;
        }
    }
}

/* 14. PEDIDO PELO WHATSAPP */

function createWhatsAppMessage() {
    if (!cart.length) return "";

    let message =
        `Olá! Gostaria de fazer um pedido na ${STORE_NAME}.\n\n`;

    message += "*MEU PEDIDO*\n";
    message += "--------------------------\n";

    cart.forEach(item => {
        const subtotal =
            Number(item.price) * Number(item.quantity);

        message +=
            `${item.quantity}x ${item.name} — ${formatPrice(subtotal)}\n`;
    });

    message += "--------------------------\n";
    message += `Subtotal: ${formatPrice(getCartTotal())}\n`;

    if (selectedShipping) {
        message +=
            `Frete (${selectedShipping.label}) — CEP ${formatCepText(shippingCep)}: ${formatPrice(selectedShipping.price)}\n`;
    }

    message +=
        `*Total: ${formatPrice(getCartTotal() + getShippingPrice())}*\n\n`;
    message += "Gostaria de receber as informações para finalizar o pedido.";

    return message;
}

function checkoutViaWhatsApp() {
    if (!cart.length) {
        alert("Seu carrinho está vazio.");
        return;
    }

    if (!selectedShipping) {
        alert("Calcule o frete e escolha uma opção de entrega antes de continuar.");
        return;
    }

    const message = createWhatsAppMessage();
    const encodedMessage = encodeURIComponent(message);

    const whatsappURL =
        `https://wa.me/${WHATSAPP_NUMBER}?text=${encodedMessage}`;

    window.open(
        whatsappURL,
        "_blank",
        "noopener,noreferrer"
    );
}

/* 14.1 CHECKOUT PELO SITE (pedido gravado no Supabase) */

/* true = compra pelo site | false = volta a enviar o pedido pelo WhatsApp */
const ONLINE_CHECKOUT_ENABLED = true;
const CREATE_ORDER_ENDPOINT = "/api/create-order";
let checkoutSubmitting = false;

function startCheckout() {
    if (!cart.length) {
        alert("Seu carrinho está vazio.");
        return;
    }

    if (!selectedShipping) {
        alert("Calcule o frete e escolha uma opção de entrega antes de continuar.");
        return;
    }

    if (!ONLINE_CHECKOUT_ENABLED) {
        checkoutViaWhatsApp();
        return;
    }

    openCheckoutModal();
}

function renderCheckoutSummary() {
    const box = document.getElementById("checkoutSummary");
    if (!box) return;

    const lines = cart.map(item => `
        <div class="checkout-summary-line">
            <span>${item.quantity}x ${escapeHTML(item.name)}</span>
            <span>${formatPrice(Number(item.price) * Number(item.quantity))}</span>
        </div>
    `).join("");

    const shippingName = selectedShipping
        ? `Frete (${escapeHTML(selectedShipping.label)}${selectedShipping.company ? " · " + escapeHTML(selectedShipping.company) : ""})`
        : "Frete";

    box.innerHTML = `
        ${lines}
        <div class="checkout-summary-line">
            <span>${shippingName}</span>
            <span>${formatPrice(getShippingPrice())}</span>
        </div>
        <div class="checkout-summary-line checkout-summary-total">
            <span>Total</span>
            <span>${formatPrice(getCartTotal() + getShippingPrice())}</span>
        </div>
    `;
}

async function fillAddressFromCep(cep) {
    try {
        const response = await fetch(`https://viacep.com.br/ws/${cep}/json/`);
        const data = await response.json();

        if (!data || data.erro) return;

        const setIfEmpty = (id, value) => {
            const field = document.getElementById(id);
            if (field && !field.value && value) field.value = value;
        };

        setIfEmpty("checkoutStreet", data.logradouro);
        setIfEmpty("checkoutDistrict", data.bairro);
        setIfEmpty("checkoutCity", data.localidade);
        setIfEmpty("checkoutState", data.uf);
    } catch (error) {
        /* sem internet no ViaCEP: o cliente preenche à mão */
    }
}

function openCheckoutModal() {
    const modal = document.getElementById("checkoutModal");
    if (!modal) return;

    closeCart();
    renderCheckoutSummary();

    const zip = document.getElementById("checkoutZip");
    if (zip) zip.value = formatCepText(shippingCep);

    const errorBox = document.getElementById("checkoutError");
    if (errorBox) errorBox.textContent = "";

    modal.classList.remove("hidden");
    modal.classList.add("active");
    document.body.classList.add("modal-open");

    fillAddressFromCep(String(shippingCep).replace(/\D/g, ""));
}

function closeCheckoutModal() {
    const modal = document.getElementById("checkoutModal");
    if (!modal) return;

    modal.classList.remove("active");
    modal.classList.add("hidden");
    document.body.classList.remove("modal-open");
}

async function submitCheckout(event) {
    event.preventDefault();

    if (checkoutSubmitting) return;

    const value = id =>
        String(document.getElementById(id)?.value ?? "").trim();

    const errorBox = document.getElementById("checkoutError");
    const submit = document.getElementById("checkoutSubmit");
    const setError = text => { if (errorBox) errorBox.textContent = text; };

    setError("");

    if (!cart.length || !selectedShipping) {
        setError("Volte ao carrinho, calcule o frete e escolha a entrega.");
        return;
    }

    const payload = {
        customer: {
            name: value("checkoutName"),
            email: value("checkoutEmail"),
            phone: value("checkoutPhone")
        },
        address: {
            zip: String(shippingCep).replace(/\D/g, ""),
            street: value("checkoutStreet"),
            number: value("checkoutNumber"),
            complement: value("checkoutComplement"),
            district: value("checkoutDistrict"),
            city: value("checkoutCity"),
            state: value("checkoutState").toUpperCase()
        },
        items: cart.map(item => ({
            id: String(item.id),
            quantity: Number(item.quantity)
        })),
        shipping: {
            cep: String(shippingCep).replace(/\D/g, ""),
            id: selectedShipping.id ?? null,
            label: selectedShipping.label,
            company: selectedShipping.company ?? ""
        }
    };

    checkoutSubmitting = true;
    submit.disabled = true;
    submit.textContent = "Enviando pedido...";

    try {
        const response = await fetch(CREATE_ORDER_ENDPOINT, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
        });

        const data = await response.json().catch(() => ({}));

        if (!response.ok || !data.paymentUrl) {
            throw new Error(
                data.error || "Não foi possível finalizar o pedido agora."
            );
        }

        window.location.href = data.paymentUrl;

    } catch (error) {
        console.error("Erro ao criar o pedido:", error);

        setError(
            error instanceof TypeError
                ? "Sem conexão com a loja. Tente novamente."
                : error.message
        );

        checkoutSubmitting = false;
        submit.disabled = false;
        submit.textContent = "Ir para o pagamento";
    }
}

function setupCheckoutEvents() {
    const form = document.getElementById("checkoutForm");
    if (form) form.addEventListener("submit", submitCheckout);

    const closeButton = document.getElementById("closeCheckoutModal");
    if (closeButton) closeButton.addEventListener("click", closeCheckoutModal);

    const backdrop = document.getElementById("checkoutBackdrop");
    if (backdrop) backdrop.addEventListener("click", closeCheckoutModal);

    document.addEventListener("keydown", event => {
        if (event.key === "Escape") closeCheckoutModal();
    });
}

/* 15. MENSAGEM TEMPORÁRIA */

function showTemporaryMessage(message) {
    let notification = document.getElementById(
        "temporaryNotification"
    );

    if (!notification) {
        notification = document.createElement("div");

        notification.id = "temporaryNotification";

        notification.style.position = "fixed";
        notification.style.bottom = "25px";
        notification.style.left = "50%";
        notification.style.zIndex = "3000";
        notification.style.padding = "13px 20px";
        notification.style.borderRadius = "999px";
        notification.style.background = "#2a1b15";
        notification.style.color = "#ffffff";
        notification.style.fontSize = "13px";
        notification.style.fontWeight = "600";
        notification.style.transform = "translateX(-50%)";
        notification.style.boxShadow = "0 8px 25px rgba(0,0,0,0.2)";

        document.body.appendChild(notification);
    }

    notification.textContent = message;
    notification.style.display = "block";

    window.clearTimeout(notification.hideTimer);

    notification.hideTimer = window.setTimeout(() => {
        notification.style.display = "none";
    }, 2500);
}

/* 16. MENU MOBILE */

function toggleMobileMenu() {
    if (!elementExists(elements.mainNav)) return;

    elements.mainNav.classList.toggle("active");

    if (elementExists(elements.menuToggle)) {
        const isOpen =
            elements.mainNav.classList.contains("active");

        elements.menuToggle.setAttribute(
            "aria-expanded",
            String(isOpen)
        );
    }
}

function closeMobileMenu() {
    if (elementExists(elements.mainNav)) {
        elements.mainNav.classList.remove("active");
    }

    if (elementExists(elements.menuToggle)) {
        elements.menuToggle.setAttribute("aria-expanded", "false");
    }
}

/* 17. EVENTOS DOS ELEMENTOS */

function setupEvents() {
    if (elementExists(elements.menuToggle)) {
        elements.menuToggle.addEventListener(
            "click",
            toggleMobileMenu
        );
    }

    if (elementExists(elements.mainNav)) {
        elements.mainNav
            .querySelectorAll("a")
            .forEach(link => {
                link.addEventListener("click", closeMobileMenu);
            });
    }

    if (elementExists(elements.openCartButton)) {
        elements.openCartButton.addEventListener("click", openCart);
    }

    if (elementExists(elements.closeCartButton)) {
        elements.closeCartButton.addEventListener("click", closeCart);
    }

    if (elementExists(elements.cartOverlay)) {
        elements.cartOverlay.addEventListener("click", closeCart);
    }

    if (elementExists(elements.checkoutButton)) {
        elements.checkoutButton.addEventListener(
            "click",
            startCheckout
        );
    }

    /* FRETE: eventos */
    if (elementExists(elements.shippingCep)) {
        elements.shippingCep.addEventListener("input", () => {
            elements.shippingCep.value =
                formatCepText(elements.shippingCep.value);
        });

        elements.shippingCep.addEventListener("keydown", event => {
            if (event.key === "Enter") {
                event.preventDefault();
                calculateShipping();
            }
        });
    }

    if (elementExists(elements.shippingButton)) {
        elements.shippingButton.addEventListener(
            "click",
            calculateShipping
        );
    }

    if (elementExists(elements.shippingOptions)) {
        elements.shippingOptions.addEventListener("change", event => {
            if (event.target.matches('input[name="shippingOption"]')) {
                selectShipping(Number(event.target.value));
            }
        });
    }

    if (elementExists(elements.productSearch)) {
        elements.productSearch.addEventListener("input", applyFilters);
    }

    if (elementExists(elements.productSort)) {
        elements.productSort.addEventListener("change", applyFilters);
    }

    if (elementExists(elements.modalClose)) {
        elements.modalClose.addEventListener(
            "click",
            closeProductModal
        );
    }

    if (elementExists(elements.productModal)) {
        elements.productModal.addEventListener("click", event => {
            if (event.target.matches(".modal-backdrop")) {
                closeProductModal();
                return;
            }

            if (event.target.closest("[data-modal-add]")) {
                if (selectedProduct) {
                    addToCart(selectedProduct.id);
                }
                return;
            }

            if (event.target.closest("[data-gallery-prev]")) {
                changeProductGalleryImage(
                    selectedProductImageIndex - 1
                );
                return;
            }

            if (event.target.closest("[data-gallery-next]")) {
                changeProductGalleryImage(
                    selectedProductImageIndex + 1
                );
                return;
            }

            const thumbnail =
                event.target.closest("[data-gallery-index]");

            if (thumbnail) {
                changeProductGalleryImage(
                    Number(thumbnail.dataset.galleryIndex)
                );
                return;
            }

            if (event.target.closest("[data-gallery-zoom-close]")) {
                const zoomOverlay = elements.productModal.querySelector(
                    "[data-gallery-zoom-overlay]"
                );

                if (zoomOverlay) {
                    zoomOverlay.classList.remove("active");
                }

                return;
            }

            if (event.target.closest("[data-gallery-zoom]")) {
                const zoomOverlay = elements.productModal.querySelector(
                    "[data-gallery-zoom-overlay]"
                );

                const zoomedImage = elements.productModal.querySelector(
                    "[data-gallery-zoomed-image]"
                );

                const currentImage =
                    selectedProductImages[selectedProductImageIndex];

                if (zoomOverlay && zoomedImage && currentImage) {
                    zoomedImage.src = currentImage;
                    zoomOverlay.classList.add("active");
                }
            }
        });
    }

    document.addEventListener("click", event => {
        const categoryButton =
            event.target.closest("[data-category]");

        if (categoryButton) {
            selectCategory(categoryButton.dataset.category);
        }
    });

    document.addEventListener("click", event => {
        const colorButton = event.target.closest("[data-pick-color]");

        if (colorButton) {
            pickGroupColor(colorButton.dataset.group, colorButton.dataset.pickColor);
            return;
        }

        const modalPick = event.target.closest("[data-modal-pick]");

        if (modalPick) {
            const picked = findProductById(modalPick.dataset.modalPick);
            if (picked) {
                groupSelection[modelKey(picked)] = {
                    color: String(picked.color ?? "").trim(),
                    variantId: picked.id
                };
                openProductModal(picked.id);
            }
            return;
        }

        const sizeButton = event.target.closest("[data-pick-size]");

        if (sizeButton) {
            pickGroupSize(sizeButton.dataset.group, sizeButton.dataset.pickSize);
            return;
        }

        const addButton =
            event.target.closest("[data-add-product]");

        if (addButton) {
            addToCart(addButton.dataset.addProduct);
            return;
        }

        const openProductButton =
            event.target.closest("[data-open-product]");

        if (openProductButton) {
            openProductModal(openProductButton.dataset.openProduct);
            return;
        }

        const increaseButton =
            event.target.closest("[data-increase-item]");

        if (increaseButton) {
            changeCartQuantity(
                increaseButton.dataset.increaseItem,
                1
            );
            return;
        }

        const decreaseButton =
            event.target.closest("[data-decrease-item]");

        if (decreaseButton) {
            changeCartQuantity(
                decreaseButton.dataset.decreaseItem,
                -1
            );
            return;
        }

        const removeButton =
            event.target.closest("[data-remove-item]");

        if (removeButton) {
            removeFromCart(removeButton.dataset.removeItem);
        }
    });

    document.addEventListener("keydown", event => {
        if (event.key !== "Escape") return;

        closeCart();
        closeProductModal();
        closeMobileMenu();
    });
}

/* 18. CABEÇALHO AO ROLAR A PÁGINA */

function setupScrollHeader() {
    if (!elementExists(elements.header)) return;

    function updateHeader() {
        elements.header.classList.toggle(
            "scrolled",
            window.scrollY > 20
        );
    }

    window.addEventListener("scroll", updateHeader, {
        passive: true
    });

    updateHeader();
}

/* 19. INICIALIZAÇÃO */

async function initializeApp() {
    loadCart();
    setupEvents();
    setupCheckoutEvents();
    setupScrollHeader();
    renderCart();

    await loadProducts();
    setupStockAutoRefresh();
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initializeApp);
} else {
    initializeApp();
}
