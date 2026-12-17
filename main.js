document.addEventListener("DOMContentLoaded", function() {
    const productListContainer = document.getElementById("product-list-container");
    const filterButtonsContainer = document.getElementById("filter-buttons");
    const searchInput = document.getElementById("search-input");
    const filterToggle = document.getElementById("filter-toggle");
    const filterClear = document.getElementById("filter-clear");
    const countStatus = document.getElementById("kits-count");

    // One spelling per tag, wherever tags are read: lowercase, trimmed, one leading #
    // removed, "gelcoat" -> "gel-coat", spaces -> "-".
    function normalizeTag(tag) {
        let t = String(tag).toLowerCase().trim().replace(/^#/, "").trim();
        if (t === "gelcoat") t = "gel-coat";
        return t.replace(/\s+/g, "-");
    }

    // Escapes HTML special characters
    function escapeHtml(str) {
        if (!str) return '';
        return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    // Function to fetch product list from Supabase affiliate_materials table
    async function loadProductList() {
        if (!productListContainer) return;
        if (typeof _sb !== 'undefined' && _sb !== null) {
            try {
                const { data, error } = await _sb
                    .from('affiliate_materials')
                    .select('id, name, url, section, tags, is_favorite')
                    .order('section', { ascending: true })
                    .order('name', { ascending: true });

                if (error) {
                    console.warn("Supabase fetch error, falling back to static HTML:", error.message);
                    await loadFallbackProductList();
                    return;
                }

                if (data && data.length > 0) {
                    renderProductsFromData(data);
                    return;
                }
            } catch (err) {
                console.warn("Exception during Supabase fetch, falling back to static HTML:", err);
                await loadFallbackProductList();
                return;
            }
        }
        
        // If _sb is not defined or data was empty, fallback
        await loadFallbackProductList();
    }

    // Render HTML structure from JSON data
    function renderProductsFromData(data) {
        // Group items by section
        const grouped = {};
        data.forEach(item => {
            const sec = item.section || "OTHER";
            if (!grouped[sec]) grouped[sec] = [];
            grouped[sec].push(item);
        });

        let html = '';
        const sections = Object.keys(grouped).sort();

        sections.forEach(section => {
            html += `<button type="button" class="collapsible">${escapeHtml(section)}</button>\n`;
            html += `<div class="content">\n  <ul>\n`;
            
            grouped[section].forEach(item => {
                // Ensure tags are a comma-separated string
                let tagsStr = "";
                if (Array.isArray(item.tags)) {
                    tagsStr = item.tags.join(",");
                } else if (typeof item.tags === 'string') {
                    tagsStr = item.tags;
                }
                
                // Add favorite tag if the flag is true
                if (item.is_favorite) {
                    const tagArray = tagsStr ? tagsStr.split(',').map(t => t.trim()) : [];
                    if (!tagArray.includes('favorite')) {
                        tagArray.push('favorite');
                        tagsStr = tagArray.join(',');
                    }
                }

                const url = item.url ? escapeHtml(item.url) : "#";
                const name = escapeHtml(item.name || "Unnamed Item");
                const materialId = escapeHtml(item.id);

                html += `    <li data-tags="${escapeHtml(tagsStr)}" data-material-id="${materialId}"><a href="${url}" target="_blank" rel="noopener">${name}</a></li>\n`;
            });
            
            html += `  </ul>\n</div>\n`;
        });

        productListContainer.innerHTML = html;
        initializePageFunctions();
    }

    // Fallback: fetch static products.html
    async function loadFallbackProductList() {
        try {
            const response = await fetch("products.html");
            if (!response.ok) {
                console.error("Failed to load products.html. Status:", response.status);
                productListContainer.innerHTML = "<p class=\"text-danger\">Error loading product list. Please try again later.</p>";
                return;
            }
            const html = await response.text();
            productListContainer.innerHTML = html;
            initializePageFunctions();
        } catch (error) {
            console.error("Error fetching product list:", error);
            productListContainer.innerHTML = "<p class=\"text-danger\">Error loading product list. Please check your connection or contact support.</p>";
        }
    }

    function initializePageFunctions() {
        // Collapsible sections
        const collapsibles = productListContainer.querySelectorAll(".collapsible");
        collapsibles.forEach(button => {
            button.classList.remove("active"); // Start collapsed
            const content = button.nextElementSibling;
            if (content && content.classList.contains("content")) {
                content.style.maxHeight = "0px";
            }

            button.addEventListener("click", function() {
                this.classList.toggle("active");
                const currentContent = this.nextElementSibling;
                if (currentContent && currentContent.classList.contains("content")) {
                    if (currentContent.style.maxHeight && currentContent.style.maxHeight !== "0px") {
                        currentContent.style.maxHeight = "0px";
                    } else {
                        currentContent.style.maxHeight = currentContent.scrollHeight + "px";
                    }
                }
            });
        });

        // Dynamically generate filter buttons
        const allTags = new Set();
        const itemsForTagExtraction = productListContainer.querySelectorAll(".content ul li");
        itemsForTagExtraction.forEach(item => {
            const tagsStr = item.getAttribute("data-tags") || "";
            tagsStr.split(",").forEach(tag => {
                const trimmedTag = normalizeTag(tag);
                if (trimmedTag) allTags.add(trimmedTag);
            });
        });

        // Clear existing buttons except "Show All"
        while (filterButtonsContainer.children.length > 1) {
            filterButtonsContainer.removeChild(filterButtonsContainer.lastChild);
        }
        
        Array.from(allTags).sort().forEach(tag => {
            const button = document.createElement("button");
            button.className = "filter-btn btn btn-outline-secondary";
            button.setAttribute("data-filter", tag);
            button.textContent = tag;
            filterButtonsContainer.appendChild(button);
        });

        // Re-attach event listeners to all filter buttons (including dynamically added ones)
        const filterButtons = filterButtonsContainer.querySelectorAll(".filter-btn");
        filterButtons.forEach(btn => {
            btn.addEventListener("click", function() {
                const filter = this.getAttribute("data-filter").toLowerCase();
                if (filter === "all") {
                    activeFilters = [];
                    filterButtons.forEach(b => b.classList.remove("active"));
                    this.classList.add("active");
                } else {
                    this.classList.toggle("active");
                    filterButtonsContainer.querySelector(".filter-btn[data-filter=\"all\"]").classList.remove("active");
                    if (this.classList.contains("active")) {
                        activeFilters.push(filter);
                    } else {
                        activeFilters = activeFilters.filter(f => f !== filter);
                    }
                    if (activeFilters.length === 0 && !filterButtonsContainer.querySelector(".filter-btn[data-filter=\"all\"]").classList.contains("active")) {
                        filterButtonsContainer.querySelector(".filter-btn[data-filter=\"all\"]").classList.add("active");
                    }
                }
                updateItemVisibility();
            });
        });
        
        // Initialize favorites after items are loaded
        initializeFavorites();
        // Initial display update
        updateItemVisibility(); 
    }

    let activeFilters = [];
    let searchQuery = "";

    if (searchInput) {
        searchInput.addEventListener("input", function() {
            searchQuery = this.value.toLowerCase().trim();
            updateItemVisibility();
        });
    }

    // Phone filter UI: the Filters (n) label, the Clear button, and the "Showing X of N" line.
    // All of it is a no-op on pages without these elements.
    function updateFilterUI() {
        if (filterToggle) filterToggle.textContent = "Filters (" + activeFilters.length + ")";
        if (filterClear) filterClear.hidden = activeFilters.length === 0;
    }
    function updateCountStatus(items) {
        if (!countStatus) return;
        const total = items.length;
        const shown = Array.from(items).filter(li => li.style.display !== "none").length;
        countStatus.textContent = shown === 0 ? "No materials match. Clear search or filters." : "Showing " + shown + " of " + total + " materials";
    }
    if (filterToggle && filterButtonsContainer) {
        filterToggle.addEventListener("click", function() {
            const open = filterButtonsContainer.classList.toggle("is-open");
            filterToggle.setAttribute("aria-expanded", open ? "true" : "false");
        });
    }
    if (filterClear && filterButtonsContainer) {
        filterClear.addEventListener("click", function() {
            const showAll = filterButtonsContainer.querySelector('.filter-btn[data-filter="all"]');
            if (showAll) showAll.click();
        });
    }

    function updateItemVisibility() {
        updateFilterUI();
        if (!productListContainer.querySelector(".content ul li")) return; // Returns if no items are loaded

        const items = productListContainer.querySelectorAll(".content ul li");
        const sections = productListContainer.querySelectorAll(".collapsible");

        items.forEach(item => {
            const tagsStr = item.getAttribute("data-tags") || "";
            const tags = tagsStr.split(",").map(normalizeTag);
            const name = (item.querySelector("a")?.textContent || item.textContent).toLowerCase();
            const descriptionNode = item.querySelector("em");
            const description = descriptionNode ? descriptionNode.textContent.toLowerCase() : "";

            const tagMatch = activeFilters.length === 0 || activeFilters.some(filter => tags.includes(filter));
            
            const searchMatch = searchQuery === "" || 
                                name.includes(searchQuery) || 
                                description.includes(searchQuery) || 
                                tags.some(tag => tag.includes(searchQuery));

            if (tagMatch && searchMatch) {
                item.style.display = "";
                item.style.opacity = "1";
                item.style.transform = "scale(1)";
            } else {
                item.style.opacity = "0";
                item.style.transform = "scale(0.95)";
                item.style.display = "none"; 
            }
        });

        updateCountStatus(items);

        sections.forEach(button => {
            const content = button.nextElementSibling;
            if (content && content.classList.contains("content")) {
                const visibleItemsInSection = Array.from(content.querySelectorAll("ul li")).filter(li => li.style.display !== "none");
                
                if (visibleItemsInSection.length > 0) {
                    if (!button.classList.contains("active")) {
                        // Auto-expands only when a search or filter is active
                        if(searchQuery !== "" || activeFilters.length > 0){
                            button.classList.add("active");
                            content.style.maxHeight = content.scrollHeight + "px";
                        }
                    } else {
                         // If already active, sets maxHeight to the current scrollHeight
                         content.style.maxHeight = content.scrollHeight + "px";
                    }
                } else {
                    if (button.classList.contains("active")) {
                        button.classList.remove("active");
                        content.style.maxHeight = "0px";
                    }
                }
            }
        });
    }

    // Per-account favorites: the star shows for every visitor. Only the click
    // behavior depends on tier: Pro toggles and persists (user_favorites table
    // for material-id items, localStorage for fallback-path items with none);
    // non-Pro opens the login modal. A Pro user logging out has the
    // interactive stars reset to unfavorited. Separate from
    // affiliate_materials.is_favorite (the "favorite" tag / the .my-favorite
    // star below), which shows the same for every visitor.
    let favoritesAuthListenerBound = false;

    // favoritesPendingMaterialIds holds the key of each favorite write in
    // flight (material_id for table-backed items, href for fallback-path
    // items). favoritesLastWriteCompletedAt holds when each write last
    // completed. A resync skips any item with a write in flight or a write
    // completed at or after the resync's start time.
    const favoritesPendingMaterialIds = new Set();
    const favoritesLastWriteCompletedAt = new Map();

    function favoritesSyncShouldSkip(key, syncStartedAt) {
        if (!key) return false;
        if (favoritesPendingMaterialIds.has(key)) return true;
        const lastWrite = favoritesLastWriteCompletedAt.get(key);
        return lastWrite !== undefined && lastWrite >= syncStartedAt;
    }

    // Reads the shared auth state and returns an object holding the user,
    // or null when signed out.
    function getCurrentSession() {
        if (typeof window.getAuthState !== 'function') return null;
        const state = window.getAuthState();
        return state.user ? { user: state.user } : null;
    }

    // Per-account favorites are Pro-only. Pro means tier is 'pro' or
    // subscription_status is 'active' in the shared profile.
    function isCurrentUserPro() {
        if (typeof window.getAuthState !== 'function') return false;
        const profile = window.getAuthState().profile;
        return !!(profile && (profile.tier === 'pro' || profile.subscription_status === 'active'));
    }

    // Fallback-path items: localStorage is the source of truth, matched by
    // href. Sets both directions (★ and ☆). Called from the Pro branch of
    // applyFavoritesProGate().
    function syncFavoriteStarsFromLocalStorage(syncStartedAt) {
        if (syncStartedAt === undefined) syncStartedAt = Date.now();
        const savedFavorites = JSON.parse(localStorage.getItem("userFavoritesChemCalc")) || [];
        const listItems = productListContainer.querySelectorAll(".content ul li");
        listItems.forEach(item => {
            const star = item.querySelector(".star-toggle:not(.my-favorite)");
            if (!star) return;
            const linkElem = item.querySelector("a");
            const materialId = item.getAttribute("data-material-id");
            const pendingKey = materialId || (linkElem ? linkElem.href : null);
            if (favoritesSyncShouldSkip(pendingKey, syncStartedAt)) return;
            const isFavorited = !!(linkElem && savedFavorites.includes(linkElem.href));
            star.classList.toggle("user-favorite", isFavorited);
            star.innerHTML = isFavorited ? "★" : "☆";
        });
    }

    // Logged-in source of truth for items WITH a data-material-id: the
    // user_favorites table (plain select -- RLS already scopes it to userId).
    // Items with no data-material-id (fallback-path) are left untouched here;
    // they stay governed by localStorage regardless of login state.
    async function syncFavoriteStarsFromTable(userId, syncStartedAt) {
        if (syncStartedAt === undefined) syncStartedAt = Date.now();
        let favoritedIds = new Set();
        try {
            const { data, error } = await _sb.from('user_favorites').select('material_id');
            if (error) {
                console.warn("Error fetching user_favorites, treating as no favorites:", error.message);
            } else if (data) {
                favoritedIds = new Set(data.map(row => row.material_id));
            }
        } catch (err) {
            console.warn("Exception fetching user_favorites, treating as no favorites:", err);
        }

        const listItems = productListContainer.querySelectorAll(".content ul li");
        listItems.forEach(item => {
            const materialId = item.getAttribute("data-material-id");
            if (!materialId) return; // fallback-path item: stays on localStorage
            if (favoritesSyncShouldSkip(materialId, syncStartedAt)) return;
            const star = item.querySelector(".star-toggle:not(.my-favorite)");
            if (!star) return;
            const isFavorited = favoritedIds.has(materialId);
            star.classList.toggle("user-favorite", isFavorited);
            star.innerHTML = isFavorited ? "★" : "☆";
        });
    }

    // Creates the interactive (non-editorial) star on one item and wires
    // its click handler. The tier is checked at click time.
    function createInteractiveStar(item) {
        const star = document.createElement("span");
        star.classList.add("star-toggle");
        star.innerHTML = "☆";
        item.insertBefore(star, item.firstChild);

        star.addEventListener("click", async function(e) {
            e.stopPropagation(); // Stops the click from reaching the li

            const pro = isCurrentUserPro();
            if (!pro) {
                // Non-Pro: no toggle and no write; opens the login modal.
                openModal('loginModal');
                return;
            }

            const materialId = item.getAttribute("data-material-id");
            const linkElem = item.querySelector("a");
            const link = linkElem ? linkElem.href : null;
            const pendingKey = materialId || link;
            const session = getCurrentSession();

            if (pendingKey) favoritesPendingMaterialIds.add(pendingKey);
            try {
                // Optimistic UI update.
                const nowFavorited = !this.classList.contains("user-favorite");
                this.classList.toggle("user-favorite");
                this.innerHTML = nowFavorited ? "★" : "☆";

                if (session && materialId) {
                    // Logged in, table-backed item.
                    const userId = session.user.id;
                    const { error } = nowFavorited
                        ? await _sb.from('user_favorites').insert({ user_id: userId, material_id: materialId })
                        : await _sb.from('user_favorites').delete().eq('user_id', userId).eq('material_id', materialId);

                    if (error) {
                        console.warn("Failed to save favorite:", error.message);
                        // Revert the optimistic update.
                        this.classList.toggle("user-favorite");
                        this.innerHTML = this.classList.contains("user-favorite") ? "★" : "☆";
                    }
                } else if (link) {
                    // Pro user, fallback-path item (no data-material-id): localStorage.
                    let favorites = JSON.parse(localStorage.getItem("userFavoritesChemCalc")) || [];
                    if (nowFavorited) {
                        if (!favorites.includes(link)) favorites.push(link);
                    } else {
                        favorites = favorites.filter(fav => fav !== link);
                    }
                    localStorage.setItem("userFavoritesChemCalc", JSON.stringify(favorites));
                }
            } finally {
                // Clears the pending key and records the completion time.
                if (pendingKey) {
                    favoritesPendingMaterialIds.delete(pendingKey);
                    favoritesLastWriteCompletedAt.set(pendingKey, Date.now());
                }
            }
        });
    }

    // Resets every interactive star to unfavorited. Editorial .my-favorite
    // stars are excluded by the selector.
    function resetInteractiveStarsToUnfavorited() {
        productListContainer.querySelectorAll(".star-toggle:not(.my-favorite)").forEach(star => {
            star.classList.remove("user-favorite");
            star.innerHTML = "☆";
        });
    }

    // Syncs the interactive stars' favorited display with Pro status. Pro:
    // sync from localStorage then the table. Not Pro: reset every
    // interactive star to unfavorited. Called once on init and on every
    // chemcalc:authchange event.
    function applyFavoritesProGate() {
        // Start time of this sync, passed to the sync functions.
        const syncStartedAt = Date.now();
        const pro = isCurrentUserPro();
        if (!pro) {
            resetInteractiveStarsToUnfavorited();
            return;
        }
        syncFavoriteStarsFromLocalStorage(syncStartedAt);
        const session = getCurrentSession();
        if (session) syncFavoriteStarsFromTable(session.user.id, syncStartedAt);
    }

    function initializeFavorites() {
        // Every item gets a star. Editorial (.my-favorite) items get the
        // non-interactive filled star; everything else gets the interactive one.
        const listItems = productListContainer.querySelectorAll(".content ul li");
        listItems.forEach(item => {
            const tags = item.getAttribute("data-tags") ? item.getAttribute("data-tags").toLowerCase() : "";
            if (tags.includes("favorite")) {
                const star = document.createElement("span");
                star.classList.add("star-toggle", "my-favorite");
                star.innerHTML = "★";
                item.insertBefore(star, item.firstChild);
                return;
            }
            createInteractiveStar(item);
        });

        // Sync the interactive stars' visual favorited state for the
        // current user (or reset them if not Pro).
        applyFavoritesProGate();

        if (!favoritesAuthListenerBound) {
            favoritesAuthListenerBound = true;
            // Re-syncs the visual state on login/logout, without a page
            // reload, on the shared chemcalc:authchange event.
            window.addEventListener('chemcalc:authchange', function () {
                applyFavoritesProGate();
            });
        }
    }

    // Affiliate click tracking
    if (productListContainer) {
        productListContainer.addEventListener("click", function(event) {
            let targetElement = event.target;
            // Traverse up the DOM tree to find an anchor tag if the click was on a child element
            while (targetElement != null && targetElement.tagName !== "A") {
                targetElement = targetElement.parentElement;
            }

            if (targetElement && targetElement.tagName === "A" && targetElement.hasAttribute("target") && targetElement.getAttribute("target") === "_blank") {
                if (typeof gtag === "function") {
                    gtag("event", "click", {
                        "event_category": "Affiliate Link",
                        "event_label": targetElement.href,
                        "value": targetElement.textContent.trim()
                    });
                }
                console.log("Affiliate link clicked: " + targetElement.href);
            }
        });
    }
    
    // Footer Year
    const currentYearSpan = document.getElementById("currentYear");
    if (currentYearSpan) {
        currentYearSpan.textContent = new Date().getFullYear();
    }

    // Initial load of product list
    loadProductList();

});
