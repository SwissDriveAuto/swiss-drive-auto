/**
 * The user data formats without the game: the collections, their validators and the race rules a server needs to
 * store and share races (the package's `./user-data` entry). Nothing here touches the DOM, WebGL or the world, so a
 * Node service can import it to accept exactly what the game writes; `./engine` re-exports the browser side.
 */
export { assertReplaces, COLLECTIONS, isCollection, validateDoc, type Collection, type StoredEntry } from './user-store.ts';
export { knownFields, type RaceCollection } from './known-fields.ts';
export { courseKey, courseLength, courseOf, drawnLength, sameLayout, withPresentation, LAYOUT_LENGTH_TOLERANCE, LAYOUT_MOVE_TOLERANCE, LAYOUT_TURN_TOLERANCE } from './race-course.ts';
export type { Course, CourseGate, CoursePose, CourseRamp, LayoutChange, LayoutVerdict, LegLength } from './race-course.ts';
export { isVehicleKind, RACE_LIMITS, type VehicleKind } from './car-specs.ts';
export { compareBuilds, isRunBuild, mapBuild, RACE_GROUPS, type RaceBuild, type RaceGroup, type RunBuild } from './race-build.ts';
export { COUNTRY_LETTERS, nameProblem, raceCountries, raceNameProblem, tidyRaceName, type Country, type NameProblem } from './race-name.ts';
export { checkRace, checkResult, playerResults, FIRST_PLAYER, RESULT_VERSION, playable, isSlug, runGates, LIMITS, RACE_FORMAT, RACE_RULES_VERSION, type RaceDoc, type PackageStamp, type ResultDoc, type PlayerResults } from './race-model.ts';
export type { EndPlace, PlaceName, RacePlaces } from './race-places.ts';
export { boxText, checkDigest, digestLv95, inQuery, parseBox, raceDigest, type RaceBox, type RaceDigest, type RaceQuery } from './race-summary.ts';
export { checkPlayers, PLAYERS_FORMAT, PLAYERS_ID, type PlayersDoc, type Player } from './players.ts';
export { checkObjects, OBJECTS_FORMAT, type ObjectsDoc, type ObjectGroup, type ObjectItem, type PlacedArea, type PlacedLine, type PlacedObject, type SavedGroup } from './object-doc.ts';
export { checkRoads, ROADS_FORMAT, type RoadsDoc, type RoadChange, type StyleChange, type StylePart } from './road-changes.ts';
export type { Stretch } from './road-place.ts';
export { checkRecipe, readRecipe, RecipeError, RECIPE_FORMAT, RECIPE_VERSION, writeRecipe, type PictureRecipe, type RecipeProblem } from './picture-recipe.ts';
