/** The app was called Orbit before. Errors and notes saved then are looked up under the name it has now. */
export const currentName = (text: string) => text.replace(/\bOrbit\b/g, 'Pagoda');
