import {namedEntities} from './named-entities.js';

export default namedEntities({
 table:'tags',
 duplicate:'Tag o tej nazwie już istnieje.',
 missing:'Nie znaleziono tagu.',
 inUse:'Nie można usunąć tagu przypisanego do kawałków.'
});
