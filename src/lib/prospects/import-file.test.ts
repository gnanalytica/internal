import { describe, expect, it } from "vitest";

import { guessColumns, parseTable, rowsToProspects } from "./import-file";

describe("parseTable", () => {
  it("reads CSV with quotes, embedded commas, newlines and doubled quotes", () => {
    const csv = '﻿Name,Company,Notes\r\n"Iyer, Meera",Acme,"said ""yes""\nthen left"\r\nRavi,,\r\n\r\n';
    expect(parseTable(csv)).toEqual([
      ["Name", "Company", "Notes"],
      ["Iyer, Meera", "Acme", 'said "yes"\nthen left'],
      ["Ravi", "", ""],
    ]);
  });
  it("reads rows pasted from a spreadsheet (tabs) and semicolon CSV", () => {
    expect(parseTable("Name\tCity\nMeera\tPune")).toEqual([["Name", "City"], ["Meera", "Pune"]]);
    expect(parseTable("Name;City\nMeera;Pune")).toEqual([["Name", "City"], ["Meera", "Pune"]]);
  });
});

describe("guessColumns", () => {
  it("maps common headers once each", () => {
    expect(guessColumns(["Full Name", "Mobile No", "Email ID", "LinkedIn Profile", "Firm", "Designation", "City", "State", "IBBI Reg No", "Remarks", "Referred by", "Owner", "Age"])).toEqual([
      "name",
      "phone",
      "email",
      "linkedinUrl",
      "organisation",
      "role",
      "city",
      "state",
      "regId",
      "notes",
      "sourceDetail",
      "assigned",
      null,
    ]);
  });
  it("reads 'contact person' as the name, and a second name-like column as nothing", () => {
    expect(guessColumns(["Bank", "Contact person", "Name"])).toEqual(["organisation", "name", null]);
  });
});

describe("rowsToProspects", () => {
  it("fills each prospect from its row, with the file's kind and source", () => {
    const t = [
      ["Name", "Remarks", "Comments", "Referred by"],
      ["Meera", "warm", "call Monday", ""],
      ["Ravi", "", "", "Ramesh"],
    ];
    expect(rowsToProspects(t, ["name", "notes", "notes", "sourceDetail"], { kind: "linkedin", source: "referral", sourceDetail: "Expo list" })).toEqual([
      { kind: "linkedin", source: "referral", sourceDetail: "Expo list", name: "Meera", notes: "warm\ncall Monday" },
      { kind: "linkedin", source: "referral", sourceDetail: "Ramesh", name: "Ravi" },
    ]);
  });
});
