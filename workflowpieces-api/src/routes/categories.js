import {namedEntities} from './named-entities.js';

export default namedEntities({
 table:'categories',
 duplicate:'Kategoria o tej nazwie już istnieje.',
 missing:'Nie znaleziono kategorii.',
 inUse:'Nie można usunąć kategorii przypisanej do kawałków.'
});
