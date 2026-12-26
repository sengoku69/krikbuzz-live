import type { PrismaClient } from '../../generated/prisma/client.js';
import { DEMO_MATCH_ID } from '@krikbuzz/shared';

/**
 * Synthetic demo data. All teams and players are fictional and clearly labelled
 * as demo content — they do not represent real people or real match results.
 */
export interface DemoPlayerSpec {
  name: string;
  shortName: string;
  role: 'BATTER' | 'WICKET_KEEPER' | 'ALL_ROUNDER' | 'BOWLER';
  battingOrder: number;
}

export interface DemoTeamSpec {
  name: string;
  shortName: string;
  primaryColor: string;
  players: DemoPlayerSpec[];
}

const player = (
  name: string,
  shortName: string,
  role: DemoPlayerSpec['role'],
  battingOrder: number,
): DemoPlayerSpec => ({ name, shortName, role, battingOrder });

export const DEMO_TEAMS: readonly DemoTeamSpec[] = [
  {
    name: 'Mumbai Strikers',
    shortName: 'MUM',
    primaryColor: '#54B8E8',
    players: [
      player('Arjun Deshmukh', 'A Deshmukh', 'BATTER', 1),
      player('Rohan Kulkarni', 'R Kulkarni', 'BATTER', 2),
      player('Vikram Patil', 'V Patil', 'BATTER', 3),
      player('Sameer Joshi', 'S Joshi', 'BATTER', 4),
      player('Nikhil Rane', 'N Rane', 'BATTER', 5),
      player('Aditya Sawant', 'A Sawant', 'WICKET_KEEPER', 6),
      player('Kunal More', 'K More', 'ALL_ROUNDER', 7),
      player('Pratik Bhosale', 'P Bhosale', 'ALL_ROUNDER', 8),
      player('Manav Shirke', 'M Shirke', 'BOWLER', 9),
      player('Yash Kadam', 'Y Kadam', 'BOWLER', 10),
      player('Omkar Pawar', 'O Pawar', 'BOWLER', 11),
    ],
  },
  {
    name: 'Chennai Chargers',
    shortName: 'CHE',
    primaryColor: '#F59E0B',
    players: [
      player('Karthik Subramanian', 'K Subramanian', 'BATTER', 1),
      player('Dinesh Iyer', 'D Iyer', 'BATTER', 2),
      player('Aravind Natarajan', 'A Natarajan', 'BATTER', 3),
      player('Suresh Balaji', 'S Balaji', 'BATTER', 4),
      player('Vignesh Rajan', 'V Rajan', 'BATTER', 5),
      player('Hari Prasad', 'H Prasad', 'WICKET_KEEPER', 6),
      player('Sathish Kumar', 'S Kumar', 'ALL_ROUNDER', 7),
      player('Praveen Selvam', 'P Selvam', 'ALL_ROUNDER', 8),
      player('Ashwin Murugan', 'A Murugan', 'BOWLER', 9),
      player('Balaji Venkatesh', 'B Venkatesh', 'BOWLER', 10),
      player('Naveen Chandran', 'N Chandran', 'BOWLER', 11),
    ],
  },
  {
    name: 'Bengaluru Blasters',
    shortName: 'BLR',
    primaryColor: '#B9F36B',
    players: [
      player('Rohit Gowda', 'R Gowda', 'BATTER', 1),
      player('Kiran Shetty', 'K Shetty', 'BATTER', 2),
      player('Anil Hegde', 'A Hegde', 'BATTER', 3),
      player('Deepak Rao', 'D Rao', 'BATTER', 4),
      player('Varun Bhat', 'V Bhat', 'BATTER', 5),
      player('Sachin Kamath', 'S Kamath', 'WICKET_KEEPER', 6),
      player('Lokesh Naik', 'L Naik', 'ALL_ROUNDER', 7),
      player('Girish Pai', 'G Pai', 'ALL_ROUNDER', 8),
      player('Harish Achar', 'H Achar', 'BOWLER', 9),
      player('Nithin Kumar', 'N Kumar', 'BOWLER', 10),
      player('Rakesh Dev', 'R Dev', 'BOWLER', 11),
    ],
  },
  {
    name: 'Delhi Dynamos',
    shortName: 'DEL',
    primaryColor: '#FF4757',
    players: [
      player('Aman Chauhan', 'A Chauhan', 'BATTER', 1),
      player('Rajat Mehra', 'R Mehra', 'BATTER', 2),
      player('Sahil Kapoor', 'S Kapoor', 'BATTER', 3),
      player('Devansh Arora', 'D Arora', 'BATTER', 4),
      player('Mohit Bhardwaj', 'M Bhardwaj', 'BATTER', 5),
      player('Yuvraj Sethi', 'Y Sethi', 'WICKET_KEEPER', 6),
      player('Ankit Malhotra', 'A Malhotra', 'ALL_ROUNDER', 7),
      player('Varun Khanna', 'V Khanna', 'ALL_ROUNDER', 8),
      player('Parth Tandon', 'P Tandon', 'BOWLER', 9),
      player('Rishabh Jain', 'R Jain', 'BOWLER', 10),
      player('Kunal Verma', 'K Verma', 'BOWLER', 11),
    ],
  },
] as const;

export const DEMO_MATCH_TITLE = 'Mumbai Strikers vs Chennai Chargers — Demo Match';
export const DEMO_MATCH_VENUE = 'Demo Stadium';

/**
 * Idempotently ensures the demo teams, their players and the `demo` match
 * exist. Never deletes or resets existing data — existing match state is
 * preserved so restarts resume from the persisted position.
 */
export async function ensureDemoData(prisma: PrismaClient): Promise<{ matchId: string }> {
  const teamIds = new Map<string, string>();

  for (const teamSpec of DEMO_TEAMS) {
    const team = await prisma.team.upsert({
      where: { shortName: teamSpec.shortName },
      update: { name: teamSpec.name, primaryColor: teamSpec.primaryColor },
      create: {
        name: teamSpec.name,
        shortName: teamSpec.shortName,
        primaryColor: teamSpec.primaryColor,
      },
    });
    teamIds.set(teamSpec.shortName, team.id);

    for (const p of teamSpec.players) {
      await prisma.player.upsert({
        where: { teamId_name: { teamId: team.id, name: p.name } },
        update: { shortName: p.shortName, role: p.role, battingOrder: p.battingOrder },
        create: {
          name: p.name,
          shortName: p.shortName,
          role: p.role,
          battingOrder: p.battingOrder,
          teamId: team.id,
        },
      });
    }
  }

  const homeId = teamIds.get('MUM');
  const awayId = teamIds.get('CHE');
  if (!homeId || !awayId) throw new Error('Demo teams MUM/CHE missing');

  const existing = await prisma.match.findUnique({ where: { id: DEMO_MATCH_ID } });
  if (!existing) {
    await prisma.match.create({
      data: {
        id: DEMO_MATCH_ID,
        title: DEMO_MATCH_TITLE,
        venue: DEMO_MATCH_VENUE,
        status: 'UPCOMING',
        homeTeamId: homeId,
        awayTeamId: awayId,
      },
    });
  }

  return { matchId: DEMO_MATCH_ID };
}
