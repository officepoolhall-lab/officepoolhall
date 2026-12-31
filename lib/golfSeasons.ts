// The events a season-long (One-and-Done) golf pool counts, by season: regular PGA Tour events
// only, one tournament a week (an opposite-field event sharing the week is left out), no team
// events, through the TOUR Championship. ESPN tournament ids from ESPN's schedule; each date is
// the Thursday it starts. Decided Nov 8 and 11, 2026 (project docs golf-2027-season-scope and
// golf-season-event-scope). A new pool's events are copied from here; the daily golf job then
// sets each event's lock from ESPN's first tee time and loads the results.

export type SeasonEvent = { espnId: string; name: string; /** The first round's date (YYYY-MM-DD). */ date: string };

export const SEASON_EVENTS: Record<number, SeasonEvent[]> = {
  2026: [
    { espnId: "401811928", name: "Sony Open in Hawaii", date: "2026-01-15" },
    { espnId: "401811929", name: "The American Express", date: "2026-01-22" },
    { espnId: "401811930", name: "Farmers Insurance Open", date: "2026-01-29" },
    { espnId: "401811931", name: "WM Phoenix Open", date: "2026-02-05" },
    { espnId: "401811932", name: "AT&T Pebble Beach Pro-Am", date: "2026-02-12" },
    { espnId: "401811933", name: "The Genesis Invitational", date: "2026-02-19" },
    { espnId: "401811934", name: "Cognizant Classic in The Palm Beaches", date: "2026-02-26" },
    { espnId: "401811935", name: "Arnold Palmer Invitational", date: "2026-03-05" },
    { espnId: "401811937", name: "THE PLAYERS Championship", date: "2026-03-12" },
    { espnId: "401811938", name: "Valspar Championship", date: "2026-03-19" },
    { espnId: "401811939", name: "Texas Children's Houston Open", date: "2026-03-26" },
    { espnId: "401811940", name: "Valero Texas Open", date: "2026-04-02" },
    { espnId: "401811941", name: "Masters Tournament", date: "2026-04-09" },
    { espnId: "401811942", name: "RBC Heritage", date: "2026-04-16" },
    { espnId: "401811943", name: "Zurich Classic of New Orleans", date: "2026-04-23" },
    { espnId: "401811944", name: "Cadillac Championship", date: "2026-04-30" },
    { espnId: "401811945", name: "Truist Championship", date: "2026-05-07" },
    { espnId: "401811947", name: "PGA Championship", date: "2026-05-14" },
    { espnId: "401811948", name: "THE CJ CUP Byron Nelson", date: "2026-05-21" },
    { espnId: "401811949", name: "Charles Schwab Challenge", date: "2026-05-28" },
    { espnId: "401811950", name: "the Memorial Tournament", date: "2026-06-04" },
    { espnId: "401811951", name: "RBC Canadian Open", date: "2026-06-11" },
    { espnId: "401811952", name: "U.S. Open", date: "2026-06-18" },
    { espnId: "401811953", name: "Travelers Championship", date: "2026-06-25" },
    { espnId: "401811954", name: "John Deere Classic", date: "2026-07-02" },
    { espnId: "401811955", name: "Genesis Scottish Open", date: "2026-07-09" },
    { espnId: "401811957", name: "The Open", date: "2026-07-16" },
    { espnId: "401811959", name: "3M Open", date: "2026-07-23" },
    { espnId: "401811960", name: "Rocket Classic", date: "2026-07-30" },
    { espnId: "401811961", name: "Wyndham Championship", date: "2026-08-06" },
    { espnId: "401811962", name: "FedEx St. Jude Championship", date: "2026-08-13" },
    { espnId: "401811963", name: "BMW Championship", date: "2026-08-20" },
    { espnId: "401811964", name: "TOUR Championship", date: "2026-08-27" },
  ],
  2027: [
    { espnId: "401916371", name: "The American Express", date: "2027-01-21" },
    { espnId: "401916372", name: "The Sentry", date: "2027-01-27" },
    { espnId: "401916373", name: "AT&T Pebble Beach Pro-Am", date: "2027-02-04" },
    { espnId: "401916374", name: "WM Phoenix Open", date: "2027-02-11" },
    { espnId: "401916375", name: "The Genesis Invitational", date: "2027-02-18" },
    { espnId: "401916377", name: "Cognizant Classic in The Palm Beaches", date: "2027-02-25" },
    { espnId: "401916378", name: "Cadillac Championship", date: "2027-03-04" },
    { espnId: "401916379", name: "THE PLAYERS Championship", date: "2027-03-11" },
    { espnId: "401916380", name: "Arnold Palmer Invitational", date: "2027-03-18" },
    { espnId: "401916381", name: "Texas Children's Houston Open", date: "2027-03-25" },
    { espnId: "401916382", name: "Valero Texas Open", date: "2027-04-01" },
    { espnId: "401916383", name: "Masters Tournament", date: "2027-04-08" },
    { espnId: "401916384", name: "RBC Heritage", date: "2027-04-15" },
    { espnId: "401916385", name: "Zurich Classic of New Orleans", date: "2027-04-22" },
    { espnId: "401916386", name: "THE CJ CUP Byron Nelson", date: "2027-04-29" },
    { espnId: "401916387", name: "Valspar Championship", date: "2027-05-06" },
    { espnId: "401916388", name: "Truist Championship", date: "2027-05-13" },
    { espnId: "401916390", name: "PGA Championship", date: "2027-05-20" },
    { espnId: "401916391", name: "Charles Schwab Challenge", date: "2027-05-27" },
    { espnId: "401916392", name: "the Memorial Tournament", date: "2027-06-03" },
    { espnId: "401916393", name: "RBC Canadian Open", date: "2027-06-10" },
    { espnId: "401916394", name: "U.S. Open", date: "2027-06-17" },
    { espnId: "401916395", name: "Travelers Championship", date: "2027-06-24" },
    { espnId: "401916396", name: "John Deere Classic", date: "2027-07-01" },
    { espnId: "401916397", name: "Genesis Scottish Open", date: "2027-07-08" },
    { espnId: "401916399", name: "The Open", date: "2027-07-15" },
    { espnId: "401916401", name: "3M Open", date: "2027-07-22" },
    { espnId: "401916402", name: "Sompo Championship", date: "2027-07-29" },
    { espnId: "401916403", name: "GO by Raymond James", date: "2027-08-05" },
    { espnId: "401916404", name: "FedEx St. Jude Championship", date: "2027-08-12" },
    { espnId: "401916405", name: "BMW Championship", date: "2027-08-19" },
    { espnId: "401916406", name: "TOUR Championship", date: "2027-08-26" },
  ],
};

/**
 * A new pool's events for golf_events: in calendar order, each locked at 6 a.m. Eastern on its
 * Thursday until the golf job sets the real first tee time (in the week before it starts).
 */
export function seasonEventRows(season: number) {
  return (SEASON_EVENTS[season] ?? []).map((e, i) => ({
    espn_id: e.espnId,
    name: e.name,
    sort_order: i + 1,
    start_at: `${e.date}T11:00:00Z`,
    status: "scheduled",
  }));
}
