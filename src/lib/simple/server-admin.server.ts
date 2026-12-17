import { getAssessmentModel } from "../llm";

/**
 * Whether a model answers when nothing is saved on the model screen: the server's environment
 * names one (or the simulated stand-in). Builds the client the calls would use; calls nothing.
 */
export function environmentModelReady(): boolean {
  try {
    getAssessmentModel();
    return true;
  } catch {
    return false;
  }
}
