import { Component, OnInit } from '@angular/core';
import { forkJoin } from 'rxjs';
import { SettingsService } from 'src/app/services/settings.service';
import { PlanService } from 'src/app/services/plan.service';
import { InventoryService, InventorySummary } from 'src/app/services/inventory.service';

type Tab = 'stock' | 'recipes' | 'profit' | 'count' | 'history';

@Component({
  selector: 'app-inventory',
  templateUrl: './inventory.component.html',
})
export class InventoryComponent implements OnInit {
  tabs: { key: Tab; label: string; icon: string }[] = [
    { key: 'stock', label: 'Stock', icon: 'inventory_2' },
    { key: 'recipes', label: 'Recetas', icon: 'menu_book' },
    { key: 'profit', label: 'Rentabilidad', icon: 'trending_up' },
    { key: 'count', label: 'Contar stock', icon: 'checklist' },
    { key: 'history', label: 'Historial', icon: 'history' },
  ];
  tab: Tab = 'stock';
  // Stock se abre directo en "Cargar compra" cuando se llega desde un botón que lo pide
  startPurchase = false;
  // Plato cuya receta se acaba de guardar: Rentabilidad lo muestra destacado
  highlightDishId: string | null = null;
  loaded = false;

  // Avance de la puesta en marcha: con qué se cuenta para guiar al usuario y para mostrar solo lo que ya sirve
  setupLoaded = false;
  hasItems = false;
  hasRecipes = false;
  dishTotal = 0; // platos en el menú
  dishWithRecipe = 0; // y cuántos ya tienen receta
  // La guía se puede ocultar (queda guardado en este equipo)
  guideHidden = this.readHidden();

  constructor(
    public settings: SettingsService,
    public plans: PlanService,
    private inventory: InventoryService,
  ) {}

  get locked(): boolean {
    return this.plans.locked('inventory');
  }

  ngOnInit() {
    // el estado vigente viene del servidor (el plan o el ajuste pudieron cambiar)
    this.settings.refresh().subscribe({
      next: () => {
        this.loaded = true;
        if (this.enabled) this.refreshSetup();
      },
      error: () => (this.loaded = true),
    });
  }

  get enabled(): boolean {
    return !!this.settings.value.inventoryActive;
  }

  // Se vuelve a mirar cada vez que Stock o Recetas guardan algo
  // Resumen para el encabezado: cuántos insumos tienen poco stock o se agotaron
  stockSummary: InventorySummary | null = null;

  refreshSetup() {
    this.inventory.summary().subscribe({ next: (s) => (this.stockSummary = s), error: () => {} });
    forkJoin({ items: this.inventory.items(), recipes: this.inventory.recipes() }).subscribe({
      next: ({ items, recipes }) => {
        this.hasItems = items.some((i) => i.active);
        this.hasRecipes = recipes.some((d) => d.ingredients.length > 0);
        this.dishTotal = recipes.length;
        this.dishWithRecipe = recipes.filter((d) => d.ingredients.length > 0).length;
        this.setupLoaded = true;
        if (!this.visibleTabs.some((t) => t.key === this.tab)) this.tab = 'stock';
      },
      // Si no se pudo saber, no se esconde nada
      error: () => {
        this.hasItems = this.hasRecipes = true;
        this.setupLoaded = true;
      },
    });
  }

  // Puesta en marcha completa: se cargó algo y hay al menos una receta (ya se puede ver la rentabilidad)
  get setupDone(): boolean {
    return this.hasItems && this.hasRecipes;
  }

  get showGuide(): boolean {
    return !this.setupDone && !this.guideHidden;
  }

  get percent(): number {
    return (this.hasItems ? 50 : 0) + (this.hasRecipes ? 50 : 0);
  }

  hideGuide(): void {
    this.guideHidden = true;
    try {
      localStorage.setItem('inventoryGuideHidden', '1');
    } catch {
      /* sin persistencia */
    }
  }

  private readHidden(): boolean {
    try {
      return localStorage.getItem('inventoryGuideHidden') === '1';
    } catch {
      return false;
    }
  }

  // Los tres del recorrido siempre a la vista; contar y el historial aparecen cuando hay insumos
  get visibleTabs() {
    return this.tabs.filter((t) => (t.key !== 'count' && t.key !== 'history') || this.hasItems);
  }

  // Los dos pasos; el primero pendiente es el "próximo". Después de eso, Rentabilidad se calcula sola.
  get steps(): { done: boolean; title: string; hint: string; cta: string; tab: Tab }[] {
    return [
      { done: this.hasItems, title: 'Cargá una compra', hint: 'Qué compraste, cuánto y a qué precio. Los insumos se crean solos.', cta: 'Cargar compra', tab: 'stock' },
      { done: this.hasRecipes, title: 'Creá la receta de un plato', hint: 'Qué lleva el plato. Al guardarla te mostramos cuánto te deja.', cta: 'Crear receta', tab: 'recipes' },
    ];
  }

  get nextStep(): number {
    return this.steps.findIndex((s) => !s.done);
  }

  get doneCount(): number {
    return this.steps.filter((s) => s.done).length;
  }


  go(tab: Tab) {
    this.startPurchase = tab === 'stock';
    this.highlightDishId = null;
    this.tab = tab;
  }

  openTab(tab: Tab) {
    this.startPurchase = false;
    this.highlightDishId = null;
    this.tab = tab;
  }

  // Terminó el paso 1: si todavía no hay ninguna receta, se pasa derecho al paso 2
  onPurchased() {
    this.startPurchase = false;
    this.hasItems = true;
    if (!this.hasRecipes) this.tab = 'recipes';
    this.refreshSetup();
  }

  // Terminó el paso 2: se muestra lo que deja ese plato
  onRecipeSaved(menuItemId: string) {
    this.hasRecipes = true;
    this.highlightDishId = menuItemId;
    this.tab = 'profit';
    this.refreshSetup();
  }
}
