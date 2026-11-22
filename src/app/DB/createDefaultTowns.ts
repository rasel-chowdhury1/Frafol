import fs from 'fs';
import path from 'path';
import { Town } from '../modules/town/town.model';
import { logger } from '../utils/logger';

const createDefaultTowns = async () => {
  try {
    // 1. Firstly check if any town exists in the database
    const isExistTown = await Town.findOne();
    if (isExistTown) {
      return;
    }

    // 2. If no town exists, find and read Slovak_towns.csv
    const csvPath = path.join(process.cwd(), 'assets', 'Slovak_towns.csv');
    const fallbackPath = path.resolve(__dirname, '../../../assets/Slovak_towns.csv');
    const targetPath = fs.existsSync(csvPath)
      ? csvPath
      : fs.existsSync(fallbackPath)
      ? fallbackPath
      : null;

    if (!targetPath) {
      logger.warn('⚠️ Slovak_towns.csv file not found in assets folder.');
      return;
    }

    let rawContent = fs.readFileSync(targetPath, 'utf8');

    // Strip UTF-8 BOM if present
    if (rawContent.charCodeAt(0) === 0xfeff) {
      rawContent = rawContent.slice(1);
    }

    const lines = rawContent
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

    const uniqueTownNames = Array.from(new Set(lines));

    if (uniqueTownNames.length === 0) {
      logger.warn('⚠️ Slovak_towns.csv is empty.');
      return;
    }

    // 3. Insert default towns into database
    const townDocs = uniqueTownNames.map((name) => ({
      name,
      isDeleted: false,
    }));

    await Town.insertMany(townDocs, { ordered: false });
    logger.info(
      `✅ Default towns seeded successfully (${townDocs.length} towns created from Slovak_towns.csv).`,
    );
  } catch (error) {
    logger.error('❌ Error seeding default towns:', error);
  }
};

export default createDefaultTowns;
