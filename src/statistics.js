function buildStats(records) {
  const stats = emptyStats();

  let averageTotal = 0;
  let averageCount = 0;

  for (const record of records) {
    stats.candidates++;

    if (record.decision === "ADMIS") {
      stats.classified++;
      stats.admitted++;
    } else if (record.decision === "ÉCHOUE") {
      stats.classified++;
      stats.failed++;
    } else {
      stats.notClassified++;
    }

    const average = Number(record.average);

    if (
      record.average !== null &&
      record.average !== undefined &&
      record.average !== "" &&
      Number.isFinite(average) &&
      record.decision !== "NON CLASSÉ"
    ) {
      averageTotal += average;
      averageCount++;
    }
  }

  if (averageCount > 0) {
    stats.average = round2(
      averageTotal / averageCount
    );
  }

  if (stats.classified > 0) {
    stats.successRate = round2(
      (stats.admitted / stats.classified) * 100
    );

    stats.failureRate = round2(
      (stats.failed / stats.classified) * 100
    );
  }

  return stats;
}
