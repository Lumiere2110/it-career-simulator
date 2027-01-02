import { OS_TEMPLATES } from '../../src/virtual/jobs/os/templates.mjs';
import { checkTemplates } from './support/jobs.mjs';

checkTemplates(OS_TEMPLATES, 20);
