import type { Locale } from "@/lib/i18n";
import type { ListingPhoto } from "@/lib/listing-photo";
import { buildPostgrestIlikeTerm } from "@/lib/postgrest-search";
import { isPublishedGroupStatus } from "@/lib/group-status";
import {
  isScheduleDay,
  SCHEDULE_DAYS,
  timeToMinutes,
  weeklyRangeOverlapsTimeWindow,
  weeklyRangesCoverTimeWindow,
  weeklyRangeOverlapsDay,
} from "@/lib/schedule-normalization";
import { supabaseSelect } from "@/lib/supabaseRest";
import { fetchCourtIdsBySportId } from "@/server/courtSports";
import { fetchSportRow } from "@/server/courtFinder";
import { localizeThailandLocation } from "@/server/thailand-location";
import { buildActiveGroupEventsOrFilter } from "@/server/groupEvents";

import { isActiveDiscoveryEvent, isGroupDiscoverable, nextGroupSessionTime } from "@/lib/group-discovery";

export type GroupPhoto = ListingPhoto;

export type GroupSessionRecord = {
  day: string;
  date?: string;
  start_time: string | null;
  end_time: string | null;
  courts?: {
    id: string;
    is_active?: boolean;
    name: string | null;
    province: string | null;
    province_id?: number | null;
    latitude: number | null;
    longitude: number | null;
    district?: string | null;
    district_id?: number | null;
  } | null;
};

export type GroupEventRecord = {
  id: string;
  group_id: string;
  court_id: string | null;
  venue_name: string | null;
  starts_at: string;
  ends_at: string | null;
  notes: string | null;
  courts?: GroupSessionRecord["courts"];
};

export type GroupCourtLinkRecord = {
  courts?: {
    id: string;
    name: string | null;
    province: string | null;
    province_id?: number | null;
    latitude: number | null;
    longitude: number | null;
    district?: string | null;
    district_id?: number | null;
  } | null;
};

export type GroupRecord = {
  group_events?: GroupEventRecord[];
  id: string;
  name: string | null;
  description: string | null;
  status?: string | null;
  updated_at: string | null;
  play_format?: "single" | "double" | null;
  player_amount?: number | null;
  allow_walk_in?: boolean | null;
  phone?: string | null;
  line_id?: string | null;
  group_photos?: GroupPhoto[] | null;
  group_sessions?: GroupSessionRecord[] | null;
  matched_sessions?: GroupSessionRecord[] | null;
  court_groups?: GroupCourtLinkRecord[] | null;
};

export type GroupFilterOptions = {
  includeUpcomingEvents?: boolean;
  prioritizeUpcoming?: boolean;
  ids?: string[];
  search?: string;
  date?: string;
  day?: string;
  startTime?: string;
  endTime?: string;
  playFormat?: string;
  allowWalkIn?: string;
  limit?: number;
  offset?: number;
};

type GroupSessionFilterRow = {
  group_id: string;
  day: string | null;
  start_time: string | null;
  end_time: string | null;
};

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DAY_BY_INDEX = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
] as const;

function resolveDateFilter(value?: string) {
  if (!value || !DATE_PATTERN.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  const calendarDate = new Date(Date.UTC(year, month - 1, day));
  if (
    calendarDate.getUTCFullYear() !== year ||
    calendarDate.getUTCMonth() !== month - 1 ||
    calendarDate.getUTCDate() !== day
  ) {
    return null;
  }
  const startMs = Date.UTC(year, month - 1, day) - 7 * 60 * 60 * 1000;
  return {
    date: value,
    day: DAY_BY_INDEX[calendarDate.getUTCDay()],
    start: new Date(startMs).toISOString(),
    end: new Date(startMs + 24 * 60 * 60 * 1000).toISOString(),
    startMs,
  };
}

function buildSearchClause(query: string) {
  const term = buildPostgrestIlikeTerm(query);
  if (!term) return undefined;
  return `(name.ilike.${term},description.ilike.${term})`;
}

function buildCourtLocationSearchClause(query: string) {
  const term = buildPostgrestIlikeTerm(query);
  if (!term) return undefined;
  return `(name.ilike.${term},address.ilike.${term},district.ilike.${term},province.ilike.${term})`;
}

async function fetchCourtIdsByLocationSearch(
  sportId: string,
  query: string,
) {
  const locationClause = buildCourtLocationSearchClause(query);
  if (!locationClause) {
    return [];
  }
  const sportCourtIds = await fetchCourtIdsBySportId(sportId);
  if (sportCourtIds.length === 0) {
    return [];
  }

  const { data } = await supabaseSelect<{ id: string }>(
    "courts",
    {
      select: "id",
      id: `in.(${sportCourtIds.join(",")})`,
      is_active: "eq.true",
      or: locationClause,
      limit: "100",
    },
    { preferCount: false },
  );

  return data?.map((court) => court.id) ?? [];
}

async function fetchGroupIdsByCourtIds(
  sportId: string,
  courtIds: string[],
  filters: GroupFilterOptions,
) {
  if (courtIds.length === 0) {
    return [];
  }

  const params: Record<string, string> = {
    select: "group_id,day,start_time,end_time",
    court_id: `in.(${courtIds.join(",")})`,
    limit: "500",
  };

  const { data } = await supabaseSelect<GroupSessionFilterRow>(
    "group_sessions",
    params,
    { preferCount: false },
  );

  const sessionsByGroup = new Map<string, GroupSessionFilterRow[]>();
  (data ?? []).forEach((session) => {
    const existing = sessionsByGroup.get(session.group_id) ?? [];
    existing.push(session);
    sessionsByGroup.set(session.group_id, existing);
  });

  const recurringGroupIds = Array.from(sessionsByGroup.entries())
    .filter(([, sessions]) => sessionsMatchScheduleFilters(sessions, filters))
    .map(([groupId]) => groupId);
  const eventGroupIds = (await fetchEventMatches(sportId, filters, courtIds)).map(
    (event) => event.group_id,
  );
  return Array.from(new Set([...recurringGroupIds, ...eventGroupIds]));
}

function sessionOverlapsDay(
  session: Pick<GroupSessionFilterRow, "day" | "start_time" | "end_time">,
  day: string,
) {
  if (!session.day) return false;
  if (!session.start_time || !session.end_time) {
    return session.day === day;
  }
  return weeklyRangeOverlapsDay(
    {
      day: session.day,
      startTime: session.start_time,
      endTime: session.end_time,
    },
    day,
  );
}

function resolveTimeWindow(filters: GroupFilterOptions) {
  const startMinute = timeToMinutes(filters.startTime);
  const endMinute = timeToMinutes(filters.endTime);
  if (startMinute === null && endMinute === null) return null;
  if (startMinute !== null && endMinute !== null) {
    if (startMinute === endMinute) {
      return { startMinute: 0, endMinute: 24 * 60 };
    }
    if (endMinute > startMinute) {
      return { startMinute, endMinute };
    }
    return { startMinute, endMinute: endMinute + 24 * 60 };
  }
  if (startMinute !== null) {
    return { startMinute, endMinute: startMinute + 1 };
  }
  return {
    startMinute: endMinute === 0 ? 24 * 60 - 1 : (endMinute as number) - 1,
    endMinute: endMinute === 0 ? 24 * 60 : (endMinute as number),
  };
}

function eventMatchesTimeWindow(
  event: Pick<GroupEventRecord, "starts_at" | "ends_at">,
  filters: GroupFilterOptions,
  dateStartMs: number,
) {
  const window = resolveTimeWindow(filters);
  if (!window) return true;
  const eventStart = new Date(event.starts_at).getTime();
  const eventEnd = event.ends_at
    ? new Date(event.ends_at).getTime()
    : eventStart + 1;
  const windowStart = dateStartMs + window.startMinute * 60 * 1000;
  const windowEnd = dateStartMs + window.endMinute * 60 * 1000;
  return eventStart < windowEnd && eventEnd > windowStart;
}

async function fetchEventMatches(
  sportId: string,
  filters: GroupFilterOptions,
  courtIds?: string[],
) {
  const date = resolveDateFilter(filters.date);
  if (courtIds && courtIds.length === 0) {
    return [] as GroupEventRecord[];
  }

  const params: Record<string, string> = {
    select:
      "id,group_id,court_id,venue_name,starts_at,ends_at,notes,courts(id,name,province,province_id,latitude:lat,longitude:lng,district,district_id),groups!inner(sport_id,status)",
    ...(date ? {starts_at: `gte.${date.start}`, and: `(starts_at.lt.${date.end})`} : {or: buildActiveGroupEventsOrFilter()}),
    "groups.sport_id": `eq.${sportId}`,
    "groups.status": "eq.published",
    order: "starts_at.asc",
    limit: "5000",
  };
  if (courtIds) {
    params.court_id = `in.(${courtIds.join(",")})`;
  }

  const { data } = await supabaseSelect<GroupEventRecord>(
    "group_events",
    params,
    { preferCount: false },
  );
  return (data ?? []).filter(event => {
    const localDate = new Intl.DateTimeFormat("en-CA", {timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit", day: "2-digit"}).format(new Date(event.starts_at));
    const eventDate = date ?? resolveDateFilter(localDate);
    return Boolean(eventDate && (!filters.day || date || filters.day === eventDate.day) && eventMatchesTimeWindow(event, filters, eventDate.startMs));
  });
}

function sessionMatchesTimeWindow(
  session: Pick<GroupSessionFilterRow, "day" | "start_time" | "end_time">,
  filters: GroupFilterOptions,
) {
  const window = resolveTimeWindow(filters);
  if (!window) return true;
  if (!session.day || !session.start_time || !session.end_time) return false;
  const days =
    filters.day && isScheduleDay(filters.day)
      ? [filters.day]
      : SCHEDULE_DAYS;
  return days.some((day) =>
    weeklyRangeOverlapsTimeWindow(
      {
        day: session.day as string,
        startTime: session.start_time,
        endTime: session.end_time,
      },
      day,
      window.startMinute,
      window.endMinute,
    ),
  );
}

function sessionsCoverTimeWindow(
  sessions: Pick<GroupSessionFilterRow, "day" | "start_time" | "end_time">[],
  filters: GroupFilterOptions,
) {
  const window = resolveTimeWindow(filters);
  if (!window) return true;
  const ranges = sessions
    .filter((session) => session.day && session.start_time && session.end_time)
    .map((session) => ({
      day: session.day as string,
      startTime: session.start_time,
      endTime: session.end_time,
    }));
  if (ranges.length === 0) return false;
  const days =
    filters.day && isScheduleDay(filters.day)
      ? [filters.day]
      : SCHEDULE_DAYS;
  return days.some((day) =>
    weeklyRangesCoverTimeWindow(
      ranges,
      day,
      window.startMinute,
      window.endMinute,
    ),
  );
}

function sessionMatchesFilters(
  session: Pick<GroupSessionFilterRow, "day" | "start_time" | "end_time">,
  filters: GroupFilterOptions,
) {
  if (
    filters.day &&
    isScheduleDay(filters.day) &&
    !sessionOverlapsDay(session, filters.day)
  ) {
    return false;
  }
  return sessionMatchesTimeWindow(session, filters);
}

function sessionsMatchScheduleFilters(
  sessions: Pick<GroupSessionFilterRow, "day" | "start_time" | "end_time">[],
  filters: GroupFilterOptions,
) {
  if (resolveTimeWindow(filters)) {
    return sessionsCoverTimeWindow(sessions, filters);
  }
  return sessions.some((session) => sessionMatchesFilters(session, filters));
}

async function fetchGroupIdsByScheduleFilters(
  sportId: string,
  filters: GroupFilterOptions,
) {
  const hasDay = filters.day && isScheduleDay(filters.day);
  const hasTime = Boolean(resolveTimeWindow(filters));
  if (!hasDay && !hasTime) return null;

  const { data } = await supabaseSelect<GroupSessionFilterRow>(
    "group_sessions",
    {
      select: "group_id,day,start_time,end_time,groups!inner(sport_id)",
      "groups.sport_id": `eq.${sportId}`,
      limit: "5000",
    },
    { preferCount: false },
  );

  const sessionsByGroup = new Map<string, GroupSessionFilterRow[]>();
  (data ?? []).forEach((session) => {
    const existing = sessionsByGroup.get(session.group_id) ?? [];
    existing.push(session);
    sessionsByGroup.set(session.group_id, existing);
  });

  return Array.from(sessionsByGroup.entries())
    .filter(([, sessions]) => sessionsMatchScheduleFilters(sessions, filters))
    .map(([groupId]) => groupId);
}

export async function fetchGroupsBySport(
  sportCode: string,
  filters: GroupFilterOptions = {},
  locale: Locale = "th",
) {
  const sportRow = await fetchSportRow(sportCode);
  if (!sportRow) {
    return { sport: null, groups: [], count: 0 };
  }

  const dateFilter = resolveDateFilter(filters.date);
  const effectiveScheduleFilters = dateFilter
    ? { ...filters, day: dateFilter.day }
    : filters;
  const recurringGroupIds = await fetchGroupIdsByScheduleFilters(
    sportRow.id,
    effectiveScheduleFilters,
  );
  const matchingEvents = dateFilter || recurringGroupIds !== null
    ? await fetchEventMatches(sportRow.id, filters)
    : [];
  const scheduleGroupIds = dateFilter || recurringGroupIds !== null
    ? Array.from(
        new Set([
          ...(recurringGroupIds ?? []),
          ...matchingEvents.map((event) => event.group_id),
        ]),
      )
    : recurringGroupIds;

  const params: Record<string, string> = {
    select:
      "id,name,description,status,updated_at,play_format,player_amount,allow_walk_in,phone,line_id,group_photos(image_url,is_primary,thumbnail_url),group_sessions(day,start_time,end_time,court_id,courts(id,name,is_active,province,province_id,latitude:lat,longitude:lng,district,district_id)),court_groups(courts(id,name,province,province_id,latitude:lat,longitude:lng,district,district_id))",
      sport_id: `eq.${sportRow.id}`,
      status: "eq.published",
    order: "updated_at.desc.nullslast,id.asc",
  };

  if (filters.limit && !filters.prioritizeUpcoming) {
    params.limit = String(filters.limit);
  }
  if (filters.includeUpcomingEvents || filters.prioritizeUpcoming) {
    params.select += ",group_events(id,group_id,court_id,venue_name,starts_at,ends_at,notes,courts(id,name,is_active,province,province_id,latitude:lat,longitude:lng,district,district_id))";
    if (!filters.prioritizeUpcoming) params["group_events.or"] = buildActiveGroupEventsOrFilter();
  }
  if (filters.offset && !filters.prioritizeUpcoming) {
    params.offset = String(filters.offset);
  }
  if (filters.search) {
    const clause = buildSearchClause(filters.search);
    if (clause) {
      const courtIds = await fetchCourtIdsByLocationSearch(
        sportRow.id,
        filters.search,
      );
      const groupIds = await fetchGroupIdsByCourtIds(
        sportRow.id,
        courtIds,
        effectiveScheduleFilters,
      );
      if (groupIds.length > 0) {
        params.or = clause.replace(/\)$/, `,id.in.(${groupIds.join(",")}))`);
      } else {
        params.or = clause;
      }
    }
  }
  if (filters.playFormat === "single" || filters.playFormat === "double") {
    params.play_format = `eq.${filters.playFormat}`;
  }
  if (filters.allowWalkIn === "true" || filters.allowWalkIn === "false") {
    params.allow_walk_in = `eq.${filters.allowWalkIn}`;
  }
  const selectedGroupIds = filters.ids
    ? filters.ids.filter((id) => !scheduleGroupIds || scheduleGroupIds.includes(id))
    : scheduleGroupIds;
  if (selectedGroupIds) {
    params.id =
      selectedGroupIds.length > 0
        ? `in.(${selectedGroupIds.join(",")})`
        : "eq.00000000-0000-0000-0000-000000000000";
  }

  const now = new Date();
  let selectedGroups: GroupRecord[];
  let count: number;
  if (filters.prioritizeUpcoming) {
    const batchSize = 100;
    const ranked: { id: string; next: number }[] = [];
    for (let offset = 0;;) {
      // Retain past event timestamps to distinguish finished one-time groups
      // from groups that never posted a dated session.
      const { data, count: total } = await supabaseSelect<GroupRecord>("groups", {
        ...params,
        select: "id,status,group_sessions(day,start_time,end_time),group_events(starts_at,ends_at)",
        limit: String(batchSize),
        offset: String(offset),
      });
      if (data.length === 0) break;
      for (const group of data) {
        if (isGroupDiscoverable(group, now)) {
          ranked.push({ id: group.id, next: nextGroupSessionTime(group, now) });
        }
      }
      offset += data.length;
      if (total !== undefined && offset >= total) break;
    }
    ranked.sort((a, b) => a.next - b.next);
    count = ranked.length;
    const start = filters.offset ?? 0;
    const page = ranked.slice(start, start + (filters.limit ?? 12));
    const results = await Promise.all(
      Array.from({ length: Math.ceil(page.length / batchSize) }, (_, index) =>
        supabaseSelect<GroupRecord>("groups", {
          select: params.select,
          sport_id: params.sport_id,
          status: params.status,
          id: `in.(${page.slice(index * batchSize, (index + 1) * batchSize).map(({ id }) => id).join(",")})`,
          "group_events.or": buildActiveGroupEventsOrFilter(now),
        }, { preferCount: false }),
      ),
    );
    const byId = new Map(results.flatMap(({ data }) => data.map((group) => [group.id, group] as const)));
    selectedGroups = page.flatMap(({ id }) => {
      const group = byId.get(id);
      return group ? [group] : [];
    });
  } else {
    const { data, count: total } = await supabaseSelect<GroupRecord>("groups", params);
    selectedGroups = data.filter((group) => isPublishedGroupStatus(group.status));
    count = total ?? 0;
  }
  const localizedGroups = await Promise.all(
    selectedGroups
      .map(async (group) => {
      const displaySessions =
        (effectiveScheduleFilters.day ||
          effectiveScheduleFilters.startTime ||
          effectiveScheduleFilters.endTime) &&
        group.group_sessions
          ? group.group_sessions.filter((session) =>
              sessionMatchesFilters(session, effectiveScheduleFilters),
            )
          : group.group_sessions;
      const groupEvents = matchingEvents.filter(
        (event) => event.group_id === group.id,
      );

      return {
        ...group,
        group_events: (group.group_events ?? []).filter(event => isActiveDiscoveryEvent(event, now)),
        matched_sessions: dateFilter
          ? [
              ...(displaySessions ?? []).map((session) => ({
                ...session,
                date: dateFilter.date,
              })),
              ...groupEvents.map((event) => ({
                day: dateFilter.day,
                date: dateFilter.date,
                start_time: new Intl.DateTimeFormat("en-GB", {
                  timeZone: "Asia/Bangkok",
                  hour: "2-digit",
                  minute: "2-digit",
                  hourCycle: "h23",
                }).format(new Date(event.starts_at)),
                end_time: event.ends_at
                  ? new Intl.DateTimeFormat("en-GB", {
                      timeZone: "Asia/Bangkok",
                      hour: "2-digit",
                      minute: "2-digit",
                      hourCycle: "h23",
                    }).format(new Date(event.ends_at))
                  : null,
                courts: event.courts,
              })),
            ].sort((a, b) =>
              (a.start_time ?? "").localeCompare(b.start_time ?? ""),
            )
          : null,
        group_sessions:
          displaySessions == null
            ? displaySessions
            : await Promise.all(
                displaySessions.map(async (session) => {
                if (!session.courts) {
                  return session;
                }
                const localized = await localizeThailandLocation(
                  session.courts,
                  locale,
                );
                return {
                  ...session,
                  courts: {
                    ...session.courts,
                    district: localized.district,
                    province: localized.province,
                  },
                };
                }),
              ),
        court_groups:
          group.court_groups == null
            ? group.court_groups
            : await Promise.all(
                group.court_groups.map(async (link) => {
                if (!link.courts) {
                  return link;
                }
                const localized = await localizeThailandLocation(
                  link.courts,
                  locale,
                );
                return {
                  ...link,
                  courts: {
                    ...link.courts,
                    district: localized.district,
                    province: localized.province,
                  },
                };
                }),
              ),
      };
    }),
  );

  return {
    sport: sportRow,
    groups: localizedGroups,
    count,
  };
}
