// Sets test environment before any application module is imported.
import { TEST_DATABASE_URL } from './test-database.js';

process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'silent';
process.env.JWT_SECRET = 'test-secret-that-is-at-least-32-characters-long';
process.env.JWT_EXPIRES_IN = '1h';
process.env.DATABASE_URL = TEST_DATABASE_URL;
process.env.CORS_ORIGINS = 'http://localhost:3000';
