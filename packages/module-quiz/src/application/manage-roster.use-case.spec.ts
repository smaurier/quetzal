import { beforeEach, describe, expect, it } from 'vitest';
import {
  InvalidExtraTimeError,
  InvalidStudentNameError,
  RosterFullError,
  RosterInUseError,
  RosterNotFoundError,
  StudentNameTakenError,
  StudentNotFoundError,
} from '../domain/errors.js';
import { ROSTER_MAX_STUDENTS } from '../domain/roster.js';
import { ManageRosterUseCase } from './manage-roster.use-case.js';
import { FakeRosterRepository } from './testing/fake-roster-repository.js';

const noExtraTime = { extraTimeKind: 'none', extraTimePercent: null } as const;

describe('ManageRosterUseCase', () => {
  let repository: FakeRosterRepository;
  let useCase: ManageRosterUseCase;
  let rosterId: string;

  beforeEach(async () => {
    repository = new FakeRosterRepository();
    useCase = new ManageRosterUseCase(repository);
    rosterId = (await useCase.create({ name: '  Seconde B  ', createdBy: 'user-elda' })).id;
  });

  it('crée une classe au nom rogné et la liste avec son nombre d élèves', async () => {
    await useCase.addStudent({ rosterId, firstName: 'Lucas', lastName: 'M.', ...noExtraTime });
    expect(await useCase.list()).toEqual([{ id: rosterId, name: 'Seconde B', studentCount: 1 }]);
  });

  it('enregistre un élève nettoyé, avec son aménagement', async () => {
    const student = await useCase.addStudent({
      rosterId,
      firstName: ' Léa ',
      lastName: '   ',
      extraTimeKind: 'one_third',
      extraTimePercent: null,
    });
    expect(student).toMatchObject({ firstName: 'Léa', lastName: null, display: 'Léa', extraTime: { kind: 'one_third' } });
  });

  it('refuse un nom que la classe a déjà, à la casse et aux accents près', async () => {
    await useCase.addStudent({ rosterId, firstName: 'Léa', lastName: 'M.', ...noExtraTime });
    await expect(useCase.addStudent({ rosterId, firstName: 'lea', lastName: 'm.', ...noExtraTime })).rejects.toThrow(
      StudentNameTakenError,
    );
  });

  it('accepte le même nom dans une autre classe', async () => {
    const otherId = (await useCase.create({ name: 'Seconde C', createdBy: 'user-elda' })).id;
    await useCase.addStudent({ rosterId, firstName: 'Léa', lastName: 'M.', ...noExtraTime });
    await expect(useCase.addStudent({ rosterId: otherId, firstName: 'Léa', lastName: 'M.', ...noExtraTime })).resolves.toBeDefined();
  });

  it('refuse un élève de plus que le plafond', async () => {
    for (let i = 1; i <= ROSTER_MAX_STUDENTS; i += 1) {
      await useCase.addStudent({ rosterId, firstName: `Élève${String(i)}`, lastName: null, ...noExtraTime });
    }
    await expect(useCase.addStudent({ rosterId, firstName: 'Dernier', lastName: null, ...noExtraTime })).rejects.toThrow(
      RosterFullError,
    );
  });

  it('refuse un prénom vide et un aménagement invalide', async () => {
    await expect(useCase.addStudent({ rosterId, firstName: ' ', lastName: 'M.', ...noExtraTime })).rejects.toThrow(
      InvalidStudentNameError,
    );
    await expect(
      useCase.addStudent({ rosterId, firstName: 'Lucas', lastName: null, extraTimeKind: 'custom', extraTimePercent: null }),
    ).rejects.toThrow(InvalidExtraTimeError);
  });

  it('refuse d ajouter un élève à une classe inconnue', async () => {
    await expect(
      useCase.addStudent({ rosterId: 'roster-unknown', firstName: 'Lucas', lastName: null, ...noExtraTime }),
    ).rejects.toThrow(RosterNotFoundError);
  });

  it('modifie un élève, et le laisse garder son propre nom', async () => {
    const student = await useCase.addStudent({ rosterId, firstName: 'Lucas', lastName: 'M.', ...noExtraTime });
    await useCase.updateStudent({
      rosterId,
      studentId: student.id,
      firstName: 'lucas',
      lastName: 'M.',
      extraTimeKind: 'custom',
      extraTimePercent: 50,
    });
    const roster = await useCase.get({ rosterId });
    expect(roster.students).toMatchObject([{ id: student.id, display: 'lucas M.', extraTime: { kind: 'custom', percent: 50 } }]);
  });

  it('refuse de donner à un élève le nom d un autre', async () => {
    await useCase.addStudent({ rosterId, firstName: 'Léa', lastName: 'M.', ...noExtraTime });
    const lucas = await useCase.addStudent({ rosterId, firstName: 'Lucas', lastName: 'M.', ...noExtraTime });
    await expect(
      useCase.updateStudent({ rosterId, studentId: lucas.id, firstName: 'Léa', lastName: 'M.', ...noExtraTime }),
    ).rejects.toThrow(StudentNameTakenError);
  });

  it('ne touche pas un élève d une autre classe', async () => {
    const otherId = (await useCase.create({ name: 'Seconde C', createdBy: 'user-elda' })).id;
    const stranger = await useCase.addStudent({ rosterId: otherId, firstName: 'Zoé', lastName: null, ...noExtraTime });
    await expect(
      useCase.updateStudent({ rosterId, studentId: stranger.id, firstName: 'Zoé', lastName: 'K.', ...noExtraTime }),
    ).rejects.toThrow(StudentNotFoundError);
    await expect(useCase.removeStudent({ rosterId, studentId: stranger.id })).rejects.toThrow(StudentNotFoundError);
    expect((await useCase.get({ rosterId: otherId })).students).toHaveLength(1);
  });

  it('retire un élève', async () => {
    const student = await useCase.addStudent({ rosterId, firstName: 'Lucas', lastName: null, ...noExtraTime });
    expect((await useCase.get({ rosterId })).students).toHaveLength(1);
    await useCase.removeStudent({ rosterId, studentId: student.id });
    expect((await useCase.get({ rosterId })).students).toEqual([]);
  });

  it('renomme et supprime une classe, et refuse une classe inconnue', async () => {
    await useCase.rename({ rosterId, name: ' Terminale ' });
    expect((await useCase.get({ rosterId })).name).toBe('Terminale');
    await useCase.delete({ rosterId });
    await expect(useCase.get({ rosterId })).rejects.toThrow(RosterNotFoundError);
    await expect(useCase.rename({ rosterId, name: 'X' })).rejects.toThrow(RosterNotFoundError);
    await expect(useCase.delete({ rosterId })).rejects.toThrow(RosterNotFoundError);
  });
});

/**
 * Relecture indépendante du 17/12 : supprimer une classe pendant qu'une séance s'en sert laisse les
 * appareils sans place sur un écran d'attente sans issue ; supprimer un élève assis coupe sa place
 * sans rien lui dire. Refusé tant que la séance est ouverte ou en cours (complément à L10).
 */
describe('ManageRosterUseCase, pendant une séance', () => {
  const none = { extraTimeKind: 'none', extraTimePercent: null } as const;

  it('refuse de supprimer une classe qu une séance ouverte ou en cours utilise', async () => {
    const repository = new FakeRosterRepository();
    const useCase = new ManageRosterUseCase(repository);
    const rosterId = (await useCase.create({ name: 'Seconde B', createdBy: 'user-elda' })).id;
    repository.liveRosterIds.add(rosterId);

    await expect(useCase.delete({ rosterId })).rejects.toThrow(RosterInUseError);
    expect(await useCase.get({ rosterId })).toBeDefined();
  });

  it('refuse de supprimer un élève assis dans une séance ouverte ou en cours, pas un autre', async () => {
    const repository = new FakeRosterRepository();
    const useCase = new ManageRosterUseCase(repository);
    const rosterId = (await useCase.create({ name: 'Seconde B', createdBy: 'user-elda' })).id;
    const lucas = await useCase.addStudent({ rosterId, firstName: 'Lucas', lastName: null, ...none });
    const lea = await useCase.addStudent({ rosterId, firstName: 'Léa', lastName: null, ...none });
    repository.liveStudentIds.add(lucas.id);

    await expect(useCase.removeStudent({ rosterId, studentId: lucas.id })).rejects.toThrow(RosterInUseError);
    await useCase.removeStudent({ rosterId, studentId: lea.id });
    expect((await useCase.get({ rosterId })).students.map((s) => s.id)).toEqual([lucas.id]);
  });
});
