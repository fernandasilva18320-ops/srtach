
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
        elements.catalogStatus.textContent =
