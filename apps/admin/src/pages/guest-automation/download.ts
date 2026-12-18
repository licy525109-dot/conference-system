import { beijing, simulationCsv, type SimJob } from "./model";

export function exportCsv(job: SimJob) {
  const blob = new Blob([simulationCsv(job)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "云端模拟-" + job.scope + "-" + beijing(job.createdAt).replace(/[ :]/g, "-") + ".csv";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
