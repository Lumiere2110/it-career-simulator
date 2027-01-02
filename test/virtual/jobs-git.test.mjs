import { GIT_TEMPLATES } from '../../src/virtual/jobs/git/templates.mjs';
import { checkTemplates } from './support/jobs.mjs';

checkTemplates(GIT_TEMPLATES, 15);
