// app.js - Crafting Hab Explorer bootstrap (rebuilt 2026-10-01 as the Hub Explorer). Builds HubModel from the hab
// export (crafting-hab-data.js), the chain's hab tables (crafting-hab-chain-data.js, which win wherever they state a
// figure), the recipes and the resources, then the Builder tab and the Ladders tab.
class HubExplorerApp extends BaseApp {
    constructor() { super(); this.init(); }

    async loadData() {
        const hab = window.craftingHabData || { habs: [], craftingStations: [], cargoStorage: [] };
        this.model = new HubModel(hab, (window.rawRecipeData && window.rawRecipeData.recipes) || [], (window.resourcesData && window.resourcesData.resources) || [], window.craftingHabChain || null);
        this.data = this.model.items;
        console.log(`Crafting Hab Explorer: ${this.data.length} hab assets, ${this.model.recipes.length} hab-asset recipes, figures from ${this.model.chain ? 'the chain' : 'the export only'}`);
    }

    initializeModules() {
        if (!this.data.length) { console.error('Crafting Hab Explorer: no hab data loaded'); return; }
        this.modules.explorer = new HubBuilder(this.model);
        this.modules.analytics = new HubLadders(this.model);
        window.hubBuilder = this.modules.explorer;
        document.addEventListener('visibilitychange', () => document.body.classList.toggle('is-hidden', document.hidden));
    }

    updateInitialView() { /* the builder renders itself; nothing to refresh */ }
    getModalId() { return 'hbNoLegacyModal'; }
}

document.addEventListener('DOMContentLoaded', () => {
    try { window.hubExplorerApp = new HubExplorerApp(); }
    catch (error) { console.error('Crafting Hab Explorer failed to start:', error); }
});
