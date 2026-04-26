require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const helmet = require('helmet');
const compression = require('compression');
const rateLimit = require('express-rate-limit');
const axios = require('axios');
const moment = require('moment');
const winston = require('winston');
const fs = require('fs');

// ==================== CONFIGURATION ====================
const CONFIG = {
    PORT: parseInt(process.env.PORT) || 3000,
    NODE_ENV: process.env.NODE_ENV || 'production',

    // Sports APIs
    SPORT_API_KEY: process.env.SPORT_API_KEY,
    ODDS_API_KEY: process.env.ODDS_API_KEY,
    API_FOOTBALL_KEY: process.env.API_FOOTBALL_KEY,
    FOOTBALL_DATA_KEY: process.env.FOOTBALL_DATA_KEY,

    // AI APIs
    DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    GROQ_API_KEY: process.env.GROQ_API_KEY,

    // News & Weather
    GNEWS_API_KEY: process.env.GNEWS_API_KEY,
    NEWS_API_KEY: process.env.NEWS_API_KEY,
    WEATHER_API_KEY: process.env.WEATHER_API_KEY || 'd8f188a2970ed003f1af67b75a1614ee',

    // Performance
    CACHE_TTL: parseInt(process.env.CACHE_TTL) || 300000,
    AI_TIMEOUT: 30000,
    BATCH_SIZE: 2,
    MAX_MATCHES: 150,
    USE_MOCK: true
};

// ==================== LOGGER ====================
const logger = winston.createLogger({
    level: 'info',
    format: winston.format.combine(
        winston.format.timestamp({ format: 'HH:mm:ss' }),
                                   winston.format.colorize(),
                                   winston.format.printf(({ timestamp, level, message }) => {
                                       return `${timestamp} ${level}: ${message}`;
                                   })
    ),
    transports: [new winston.transports.Console()]
});

logger.success = (msg) => logger.info(`✅ ${msg}`);
logger.api = (msg) => logger.info(`📡 ${msg}`);
logger.ai = (msg) => logger.info(`🤖 ${msg}`);
logger.news = (msg) => logger.info(`📰 ${msg}`);
logger.weather = (msg) => logger.info(`🌤️ ${msg}`);
logger.warning = (msg) => logger.warn(`⚠️ ${msg}`);
logger.error = (msg) => logger.error(`❌ ${msg}`);

// ==================== ERROR HANDLER ====================
class ErrorHandler {
    static handle(error, context = '') {
        const errorMessage = error?.message || String(error);
        const errorStack = error?.stack || '';
        const errorCode = error?.response?.status || error?.code || 'UNKNOWN';

        logger.error(`[${context}] ${errorCode}: ${errorMessage}`);

        // Log stack trace in development
        if (CONFIG.NODE_ENV === 'development' && errorStack) {
            console.error(errorStack);
        }

        return {
            success: false,
            error: errorMessage,
            code: errorCode,
            context,
            timestamp: new Date().toISOString()
        };
    }

    static async safeAsync(fn, context = '', fallback = null) {
        try {
            return await fn();
        } catch (error) {
            this.handle(error, context);
            return fallback;
        }
    }

    static async safePromise(promise, context = '', fallback = null) {
        try {
            return await promise;
        } catch (error) {
            this.handle(error, context);
            return fallback;
        }
    }
}

// ==================== UTILITY FUNCTIONS ====================
const utils = {
    sleep: (ms) => new Promise(resolve => setTimeout(resolve, ms)),

    generateId: () => `${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,

    random: (min, max) => Math.floor(Math.random() * (max - min + 1)) + min,

    extractCityFromTeam: (teamName) => {
        if (!teamName) return 'London';

        const cityMap = {
            'Manchester': 'Manchester', 'Liverpool': 'Liverpool', 'Arsenal': 'London',
            'Chelsea': 'London', 'Tottenham': 'London', 'West Ham': 'London',
            'Crystal Palace': 'London', 'Fulham': 'London', 'Brentford': 'London',
            'Newcastle': 'Newcastle', 'Aston Villa': 'Birmingham', 'Wolves': 'Wolverhampton',
            'Real Madrid': 'Madrid', 'Barcelona': 'Barcelona', 'Atletico': 'Madrid',
            'Sevilla': 'Seville', 'Valencia': 'Valencia', 'Villarreal': 'Villarreal',
            'Bayern': 'Munich', 'Dortmund': 'Dortmund', 'Leipzig': 'Leipzig',
            'Leverkusen': 'Leverkusen', 'Stuttgart': 'Stuttgart', 'Frankfurt': 'Frankfurt',
            'Juventus': 'Turin', 'Inter': 'Milan', 'Milan': 'Milan', 'Napoli': 'Naples',
            'Roma': 'Rome', 'Lazio': 'Rome', 'Fiorentina': 'Florence', 'Atalanta': 'Bergamo',
            'PSG': 'Paris', 'Marseille': 'Marseille', 'Lyon': 'Lyon', 'Monaco': 'Monaco',
            'Lille': 'Lille', 'Rennes': 'Rennes', 'Nice': 'Nice', 'Lens': 'Lens',
            'Ajax': 'Amsterdam', 'PSV': 'Eindhoven', 'Feyenoord': 'Rotterdam',
            'Benfica': 'Lisbon', 'Porto': 'Porto', 'Sporting': 'Lisbon', 'Braga': 'Braga'
        };

        for (const [key, city] of Object.entries(cityMap)) {
            if (teamName.includes(key)) return city;
        }
        return 'London';
    },

    safeJsonParse: (str, fallback = {}) => {
        try {
            return JSON.parse(str);
        } catch (e) {
            return fallback;
        }
    }
};

// ==================== IN-MEMORY CACHE ====================
class MemoryCache {
    constructor() {
        this.matches = new Map();
        this.analysis = new Map();
        this.teamNews = new Map();
        this.weather = new Map();
        this.teamStats = new Map();
        this.h2h = new Map();
        this.leagues = new Set();
        this.lastFetch = 0;
        this.errors = new Map();
    }

    setMatches(matches) {
        try {
            if (!Array.isArray(matches)) {
                logger.warning('Attempted to cache non-array matches');
                return;
            }
            this.matches.clear();
            this.leagues.clear();
            matches.forEach(m => {
                if (m?.id) {
                    this.matches.set(m.id, m);
                    if (m.league) this.leagues.add(m.league);
                }
            });
            this.lastFetch = Date.now();
            logger.success(`Cached ${this.matches.size} matches`);
        } catch (e) {
            ErrorHandler.handle(e, 'Cache.setMatches');
        }
    }

    getMatches(league = null, limit = 500) {
        try {
            let matches = Array.from(this.matches.values());
            if (league && league !== 'all') {
                matches = matches.filter(m => m.league === league);
            }
            matches.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
            return matches.slice(0, limit);
        } catch (e) {
            ErrorHandler.handle(e, 'Cache.getMatches');
            return [];
        }
    }

    getLeagues() {
        try {
            return Array.from(this.leagues).sort();
        } catch (e) {
            return [];
        }
    }

    setAnalysis(matchId, analysis) {
        try {
            if (!matchId || !analysis) return;
            this.analysis.set(matchId, { ...analysis, cachedAt: Date.now() });
        } catch (e) {
            ErrorHandler.handle(e, 'Cache.setAnalysis');
        }
    }

    getAnalysis(matchId) {
        try {
            return this.analysis.get(matchId);
        } catch (e) {
            return null;
        }
    }

    setTeamNews(teamName, news) {
        try {
            if (!teamName) return;
            this.teamNews.set(teamName.toLowerCase(), { news, cachedAt: Date.now() });
        } catch (e) {}
    }

    getTeamNews(teamName) {
        try {
            return this.teamNews.get(teamName?.toLowerCase());
        } catch (e) {
            return null;
        }
    }

    setWeather(city, weather) {
        try {
            if (!city) return;
            this.weather.set(city.toLowerCase(), { weather, cachedAt: Date.now() });
        } catch (e) {}
    }

    getWeather(city) {
        try {
            return this.weather.get(city?.toLowerCase());
        } catch (e) {
            return null;
        }
    }

    setTeamStats(teamName, stats) {
        try {
            if (!teamName) return;
            this.teamStats.set(teamName.toLowerCase(), { stats, cachedAt: Date.now() });
        } catch (e) {}
    }

    getTeamStats(teamName) {
        try {
            return this.teamStats.get(teamName?.toLowerCase());
        } catch (e) {
            return null;
        }
    }

    setH2H(key, h2h) {
        try {
            if (!key) return;
            this.h2h.set(key, { h2h, cachedAt: Date.now() });
        } catch (e) {}
    }

    getH2H(key) {
        try {
            return this.h2h.get(key);
        } catch (e) {
            return null;
        }
    }

    recordError(endpoint, error) {
        const key = `${endpoint}_${Date.now()}`;
        this.errors.set(key, { endpoint, error: error.message, timestamp: Date.now() });

        // Keep only last 100 errors
        if (this.errors.size > 100) {
            const oldest = Array.from(this.errors.keys()).sort()[0];
            this.errors.delete(oldest);
        }
    }

    getErrors() {
        return Array.from(this.errors.values());
    }

    clear() {
        try {
            this.matches.clear();
            this.analysis.clear();
            this.teamNews.clear();
            this.weather.clear();
            this.teamStats.clear();
            this.h2h.clear();
            this.leagues.clear();
            this.lastFetch = 0;
            logger.info('Cache cleared');
        } catch (e) {
            ErrorHandler.handle(e, 'Cache.clear');
        }
    }
}

const cache = new MemoryCache();

// ==================== RICH MOCK DATA GENERATOR ====================
const mockData = {
    leagues: [
        'Premier League', 'La Liga', 'Serie A', 'Bundesliga', 'Ligue 1',
        'Eredivisie', 'Primeira Liga', 'Brasileirao', 'MLS', 'Champions League',
        'Europa League', 'Championship', 'Serie B', 'Bundesliga 2', 'Ligue 2',
        'Saudi Pro League', 'J1 League', 'K League 1', 'A-League', 'Super Lig'
    ],

    teams: {
        'Premier League': {
            teams: ['Manchester City', 'Arsenal', 'Liverpool', 'Aston Villa', 'Tottenham', 'Manchester United', 'Newcastle', 'Chelsea', 'West Ham', 'Brighton', 'Bournemouth', 'Crystal Palace', 'Wolves', 'Fulham', 'Everton', 'Brentford', 'Nottingham Forest', 'Luton', 'Burnley', 'Sheffield United'],
            country: 'England'
        },
        'La Liga': {
            teams: ['Real Madrid', 'Barcelona', 'Girona', 'Atletico Madrid', 'Athletic Bilbao', 'Real Sociedad', 'Real Betis', 'Villarreal', 'Valencia', 'Sevilla', 'Osasuna', 'Getafe', 'Alaves', 'Mallorca', 'Celta Vigo', 'Rayo Vallecano', 'Las Palmas', 'Cadiz', 'Granada', 'Almeria'],
            country: 'Spain'
        },
        'Serie A': {
            teams: ['Inter Milan', 'AC Milan', 'Juventus', 'Bologna', 'Roma', 'Atalanta', 'Napoli', 'Lazio', 'Fiorentina', 'Torino', 'Monza', 'Genoa', 'Lecce', 'Udinese', 'Cagliari', 'Empoli', 'Frosinone', 'Sassuolo', 'Verona', 'Salernitana'],
            country: 'Italy'
        },
        'Bundesliga': {
            teams: ['Bayer Leverkusen', 'Bayern Munich', 'Stuttgart', 'RB Leipzig', 'Borussia Dortmund', 'Eintracht Frankfurt', 'Hoffenheim', 'Freiburg', 'Augsburg', 'Werder Bremen', 'Heidenheim', 'Borussia Monchengladbach', 'Wolfsburg', 'Bochum', 'Mainz', 'Union Berlin', 'Koln', 'Darmstadt'],
            country: 'Germany'
        },
        'Ligue 1': {
            teams: ['PSG', 'Monaco', 'Brest', 'Lille', 'Nice', 'Lens', 'Marseille', 'Rennes', 'Lyon', 'Toulouse', 'Reims', 'Montpellier', 'Strasbourg', 'Nantes', 'Le Havre', 'Lorient', 'Metz', 'Clermont'],
            country: 'France'
        }
    },

    venues: {
        'Manchester City': 'Etihad Stadium', 'Arsenal': 'Emirates Stadium', 'Liverpool': 'Anfield',
        'Manchester United': 'Old Trafford', 'Chelsea': 'Stamford Bridge', 'Tottenham': 'Tottenham Hotspur Stadium',
        'Real Madrid': 'Santiago Bernabeu', 'Barcelona': 'Camp Nou', 'Atletico Madrid': 'Metropolitano',
        'Bayern Munich': 'Allianz Arena', 'Dortmund': 'Signal Iduna Park',
        'Juventus': 'Allianz Stadium', 'Inter Milan': 'San Siro', 'AC Milan': 'San Siro',
        'PSG': 'Parc des Princes', 'Marseille': 'Stade Velodrome'
    },

    generateMatches: function(count = 150) {
        try {
            const matches = [];
            const now = Date.now();

            for (let i = 0; i < count; i++) {
                const leagueNames = Object.keys(this.teams);
                const league = leagueNames[Math.floor(Math.random() * leagueNames.length)];
                const leagueData = this.teams[league];
                const leagueTeams = leagueData?.teams || ['Team A', 'Team B'];

                const homeTeam = leagueTeams[Math.floor(Math.random() * leagueTeams.length)];
                let awayTeam = leagueTeams[Math.floor(Math.random() * leagueTeams.length)];
                while (awayTeam === homeTeam) {
                    awayTeam = leagueTeams[Math.floor(Math.random() * leagueTeams.length)];
                }

                const daysAhead = Math.floor(Math.random() * 7);
                const hour = utils.random(12, 21);
                const minute = [0, 15, 30, 45][Math.floor(Math.random() * 4)];
                const timestamp = now + (daysAhead * 86400000) + (hour * 3600000) + (minute * 60000);

                const isLive = Math.random() < 0.08;

                matches.push({
                    id: utils.generateId(),
                             source: 'Mock Data',
                             league,
                             country: leagueData?.country || 'Unknown',
                             home: homeTeam,
                             away: awayTeam,
                             time: moment(timestamp).format('HH:mm'),
                             date: moment(timestamp).format('YYYY-MM-DD'),
                             timestamp,
                             status: isLive ? 'LIVE' : 'Scheduled',
                             isLive,
                             homeScore: isLive ? utils.random(0, 3) : 0,
                             awayScore: isLive ? utils.random(0, 2) : 0,
                             minute: isLive ? utils.random(1, 90) : 0,
                             venue: this.venues[homeTeam] || `${homeTeam} Stadium`,
                             city: utils.extractCityFromTeam(homeTeam),
                             referee: this.generateReferee(),
                             odds: {
                                 home: (Math.random() * 3 + 1.5).toFixed(2),
                             draw: (Math.random() * 2 + 3).toFixed(2),
                             away: (Math.random() * 4 + 2).toFixed(2)
                             }
                });
            }

            return matches.sort((a, b) => a.timestamp - b.timestamp);
        } catch (e) {
            ErrorHandler.handle(e, 'MockData.generateMatches');
            return [];
        }
    },

    generateReferee: function() {
        const referees = ['Michael Oliver', 'Anthony Taylor', 'Daniele Orsato', 'Felix Brych', 'Clement Turpin', 'Danny Makkelie', 'Szymon Marciniak', 'Jesus Gil Manzano', 'Slavko Vincic', 'Istvan Kovacs'];
        return referees[Math.floor(Math.random() * referees.length)];
    },

    generateTeamStats: function(teamName, league) {
        try {
            const played = utils.random(25, 35);
            const wins = utils.random(8, 22);
            const draws = utils.random(3, 12);
            const losses = played - wins - draws;
            const goalsFor = wins * 2 + draws + utils.random(-5, 15);
            const goalsAgainst = losses * 1.5 + draws * 0.8 + utils.random(-5, 10);

            const formOptions = ['W', 'D', 'L'];
            const form = [];
            for (let i = 0; i < 5; i++) {
                form.push(formOptions[Math.floor(Math.random() * 3)]);
            }

            return {
                team: teamName,
                league,
                position: utils.random(1, 20),
                played,
                wins,
                draws,
                losses,
                goalsFor,
                goalsAgainst,
                goalDifference: goalsFor - goalsAgainst,
                cleanSheets: utils.random(3, 12),
                failedToScore: utils.random(2, 8),
                avgGoalsScored: (goalsFor / played).toFixed(2),
                avgGoalsConceded: (goalsAgainst / played).toFixed(2),
                form: form.join(''),
                    formArray: form,
                        homeWins: Math.floor(wins * 0.6),
                        homeDraws: Math.floor(draws * 0.5),
                        homeLosses: Math.floor(losses * 0.4),
                        awayWins: Math.floor(wins * 0.4),
                        awayDraws: Math.floor(draws * 0.5),
                        awayLosses: Math.floor(losses * 0.6),
                        xG: (goalsFor * 0.9).toFixed(2),
                        xGA: (goalsAgainst * 1.1).toFixed(2),
                        topScorer: this.generateTopScorer(teamName),
                        injuredPlayers: this.generateInjuries(teamName),
                        last5Matches: this.generateLast5Matches(teamName, form)
            };
        } catch (e) {
            ErrorHandler.handle(e, 'MockData.generateTeamStats');
            return this.getFallbackTeamStats(teamName);
        }
    },

    getFallbackTeamStats: function(teamName) {
        return {
            team: teamName,
            position: 10,
            played: 30,
            wins: 12,
            draws: 8,
            losses: 10,
            goalsFor: 40,
            goalsAgainst: 38,
            form: 'WDLWD',
                formArray: ['W', 'D', 'L', 'W', 'D']
        };
    },

    generateTopScorer: function(teamName) {
        const players = {
            'Manchester City': 'Erling Haaland', 'Arsenal': 'Bukayo Saka', 'Liverpool': 'Mohamed Salah',
            'Real Madrid': 'Jude Bellingham', 'Barcelona': 'Robert Lewandowski', 'Bayern Munich': 'Harry Kane',
            'PSG': 'Kylian Mbappe', 'Inter Milan': 'Lautaro Martinez'
        };
        return players[teamName] || `${teamName} Forward`;
    },

    generateInjuries: function(teamName) {
        const allInjuries = [
            { player: 'Defender', reason: 'Hamstring', return: '1-2 weeks' },
            { player: 'Midfielder', reason: 'Ankle', return: '2-3 weeks' },
            { player: 'Forward', reason: 'Knee', return: '1 month' },
            { player: 'Winger', reason: 'Groin', return: '1 week' }
        ];

        const count = Math.random() > 0.7 ? utils.random(1, 3) : 0;
        return allInjuries.slice(0, count);
    },

    generateLast5Matches: function(teamName, form) {
        const matches = [];
        const opponents = ['Team A', 'Team B', 'Team C', 'Team D', 'Team E'];

        for (let i = 0; i < 5; i++) {
            const result = form[i] || 'W';
            const homeScore = result === 'W' ? utils.random(1, 4) : (result === 'D' ? utils.random(0, 2) : utils.random(0, 1));
            const awayScore = result === 'L' ? utils.random(1, 3) : (result === 'D' ? homeScore : utils.random(0, 1));

            matches.push({
                opponent: opponents[i],
                result: result,
                score: `${homeScore}-${awayScore}`,
                home: i % 2 === 0,
                date: moment().subtract((i + 1) * 7, 'days').format('YYYY-MM-DD')
            });
        }

        return matches;
    },

    generateH2H: function(homeTeam, awayTeam) {
        try {
            const h2h = [];
            const count = utils.random(5, 10);

            for (let i = 0; i < count; i++) {
                const homeScore = utils.random(0, 4);
                const awayScore = utils.random(0, 3);
                const isHomeWin = homeScore > awayScore;
                const isDraw = homeScore === awayScore;

                h2h.push({
                    date: moment().subtract(i * 3 + 2, 'months').format('YYYY-MM-DD'),
                         home: i % 2 === 0 ? homeTeam : awayTeam,
                         away: i % 2 === 0 ? awayTeam : homeTeam,
                         homeScore: i % 2 === 0 ? homeScore : awayScore,
                         awayScore: i % 2 === 0 ? awayScore : homeScore,
                         winner: isDraw ? 'draw' : (i % 2 === 0 ? (isHomeWin ? 'home' : 'away') : (isHomeWin ? 'away' : 'home'))
                });
            }

            return h2h;
        } catch (e) {
            ErrorHandler.handle(e, 'MockData.generateH2H');
            return [];
        }
    },

    generateTeamNews: function(teamName) {
        try {
            const positiveNews = [
                { title: `${teamName} in confident mood ahead of crucial clash`, description: 'Manager praises team spirit and preparation.' },
                { title: `Key player returns to full training for ${teamName}`, description: 'Major boost as star player recovers from injury.' },
                { title: `${teamName} unbeaten in last 5 matches`, description: 'Impressive form continues as team eyes top spot.' }
            ];

            const neutralNews = [
                { title: `${teamName} prepare for upcoming fixture`, description: 'Full squad in training ahead of important match.' },
                { title: `Tactical analysis: How ${teamName} could line up`, description: 'Manager faces selection dilemma.' }
            ];

            const negativeNews = [
                { title: `Injury crisis deepens at ${teamName}`, description: 'Three key players ruled out of upcoming fixture.' },
                { title: `${teamName} struggling for form`, description: 'Just one win in last five matches.' }
            ];

            const allNews = [...positiveNews, ...neutralNews, ...negativeNews];
            const shuffled = allNews.sort(() => Math.random() - 0.5);
            const count = utils.random(4, 8);

            return shuffled.slice(0, count).map(n => ({
                ...n,
                source: ['Sky Sports', 'BBC Sport', 'ESPN', 'The Athletic', 'Goal.com'][Math.floor(Math.random() * 5)],
                                                      publishedAt: moment().subtract(utils.random(1, 48), 'hours').toISOString(),
                                                      sentiment: positiveNews.includes(n) ? 'positive' : (negativeNews.includes(n) ? 'negative' : 'neutral'),
                                                      url: '#'
            }));
        } catch (e) {
            ErrorHandler.handle(e, 'MockData.generateTeamNews');
            return [{ title: `${teamName} preparing for match`, description: 'Team news unavailable', sentiment: 'neutral' }];
        }
    },

    generateWeather: function(city) {
        try {
            const conditions = ['Clear', 'Clouds', 'Rain', 'Drizzle', 'Mist'];
            const condition = conditions[Math.floor(Math.random() * conditions.length)];
            const temp = utils.random(8, 22);

            return {
                city,
                temp,
                feels_like: temp + utils.random(-3, 3),
                humidity: utils.random(45, 85),
                condition,
                description: `${condition.toLowerCase()} sky`,
                wind_speed: (Math.random() * 8 + 2).toFixed(1),
                wind_direction: utils.random(0, 359),
                rain: condition === 'Rain' ? utils.random(1, 8) : 0,
                pressure: utils.random(1000, 1025),
                visibility: utils.random(8000, 10000),
                icon: condition.toLowerCase()
            };
        } catch (e) {
            ErrorHandler.handle(e, 'MockData.generateWeather');
            return { city, temp: 18, condition: 'Clear', description: 'clear sky' };
        }
    }
};

// ==================== WEATHER API ====================
class WeatherAPI {
    static async getWeather(city) {
        if (!city) {
            return mockData.generateWeather('London');
        }

        try {
            const cached = cache.getWeather(city);
            if (cached && Date.now() - cached.cachedAt < 3600000) {
                return cached.weather;
            }

            // Try real API first
            if (CONFIG.WEATHER_API_KEY && !CONFIG.USE_MOCK) {
                try {
                    const response = await axios.get('https://api.openweathermap.org/data/2.5/weather', {
                        params: { q: city, appid: CONFIG.WEATHER_API_KEY, units: 'metric' },
                        timeout: 8000
                    });

                    const weather = {
                        city,
                        temp: response.data.main.temp,
                        feels_like: response.data.main.feels_like,
                        humidity: response.data.main.humidity,
                        condition: response.data.weather[0].main,
                        description: response.data.weather[0].description,
                        wind_speed: response.data.wind.speed,
                        rain: response.data.rain?.['1h'] || 0,
                        pressure: response.data.main.pressure,
                        icon: response.data.weather[0].icon
                    };

                    cache.setWeather(city, weather);
                    logger.weather(`Weather for ${city}: ${weather.temp}°C, ${weather.condition}`);
                    return weather;
                } catch (apiError) {
                    logger.warning(`Weather API failed for ${city}: ${apiError.message}`);
                }
            }

            // Fallback to mock data
            const weather = mockData.generateWeather(city);
            cache.setWeather(city, weather);
            logger.weather(`Mock weather for ${city}: ${weather.temp}°C, ${weather.condition}`);
            return weather;

        } catch (e) {
            ErrorHandler.handle(e, `WeatherAPI.getWeather(${city})`);
            return mockData.generateWeather(city);
        }
    }
}

// ==================== NEWS API ====================
class NewsAPI {
    static async getTeamNews(teamName) {
        if (!teamName) {
            return mockData.generateTeamNews('Unknown Team');
        }

        try {
            const cached = cache.getTeamNews(teamName);
            if (cached && Date.now() - cached.cachedAt < 3600000) {
                return cached.news;
            }

            // Try real API first
            if (CONFIG.GNEWS_API_KEY && !CONFIG.USE_MOCK) {
                try {
                    const response = await axios.get('https://gnews.io/api/v4/search', {
                        params: { q: `${teamName} football`, lang: 'en', max: 8, apikey: CONFIG.GNEWS_API_KEY },
                        timeout: 8000
                    });

                    const news = response.data.articles?.map(a => ({
                        title: a.title,
                        description: a.description,
                        source: a.source.name,
                        publishedAt: a.publishedAt,
                        url: a.url,
                        sentiment: a.title.toLowerCase().includes('injury') ? 'negative' :
                        a.title.toLowerCase().includes('win') ? 'positive' : 'neutral'
                    })) || [];

                    if (news.length > 0) {
                        cache.setTeamNews(teamName, news);
                        logger.news(`${news.length} news articles for ${teamName}`);
                        return news;
                    }
                } catch (apiError) {
                    logger.warning(`News API failed for ${teamName}: ${apiError.message}`);
                }
            }

            // Fallback to mock data
            const news = mockData.generateTeamNews(teamName);
            cache.setTeamNews(teamName, news);
            logger.news(`Mock: ${news.length} news articles for ${teamName}`);
            return news;

        } catch (e) {
            ErrorHandler.handle(e, `NewsAPI.getTeamNews(${teamName})`);
            return mockData.generateTeamNews(teamName);
        }
    }
}

// ==================== SPORTS DATA PROVIDER ====================
class SportsDataProvider {
    static async fetchMatches() {
        logger.api('🚀 Generating comprehensive match data...');

        try {
            // Generate rich mock matches
            const matches = mockData.generateMatches(CONFIG.MAX_MATCHES);

            // Generate and cache team stats for all teams
            const allTeams = new Set();
            matches.forEach(m => {
                if (m?.home) allTeams.add(m.home);
                if (m?.away) allTeams.add(m.away);
            });

                for (const team of allTeams) {
                    if (!cache.getTeamStats(team)) {
                        const stats = mockData.generateTeamStats(team, 'League');
                        cache.setTeamStats(team, stats);
                    }
                }

                cache.setMatches(matches);
                logger.success(`Generated ${matches.length} matches with full data`);
                return matches;

        } catch (e) {
            ErrorHandler.handle(e, 'SportsDataProvider.fetchMatches');
            cache.recordError('fetchMatches', e);
            return [];
        }
    }

    static async getTeamStats(teamName) {
        try {
            const cached = cache.getTeamStats(teamName);
            if (cached) return cached.stats;

            const stats = mockData.generateTeamStats(teamName, 'League');
            cache.setTeamStats(teamName, stats);
            return stats;
        } catch (e) {
            ErrorHandler.handle(e, `SportsDataProvider.getTeamStats(${teamName})`);
            return mockData.getFallbackTeamStats(teamName);
        }
    }

    static async getH2H(homeTeam, awayTeam) {
        try {
            const key = `${homeTeam?.toLowerCase()}_${awayTeam?.toLowerCase()}`;
            const cached = cache.getH2H(key);
            if (cached) return cached.h2h;

            const h2h = mockData.generateH2H(homeTeam, awayTeam);
            cache.setH2H(key, h2h);
            return h2h;
        } catch (e) {
            ErrorHandler.handle(e, `SportsDataProvider.getH2H`);
            return [];
        }
    }
}

// ==================== AI ANALYSIS ENGINE ====================
class AIAnalyzer {

    static async analyzeWithDeepSeek(match, context) {
        if (!CONFIG.DEEPSEEK_API_KEY) return null;

        try {
            logger.ai(`DeepSeek: ${match.home} vs ${match.away}`);

            const prompt = `Analyze this football match with all available data:

            ${match.home} vs ${match.away}
            League: ${match.league}
            Venue: ${match.venue}
            Weather: ${context.weather?.temp || 18}°C, ${context.weather?.condition || 'Clear'}
            ${match.referee ? `Referee: ${match.referee}` : ''}

            ${match.home} Form: ${context.homeStats?.form || 'Unknown'}
            ${match.away} Form: ${context.awayStats?.form || 'Unknown'}

            Return ONLY valid JSON:
            {
                "prediction": "HOME_WIN" or "DRAW" or "AWAY_WIN",
                "confidence": 0-100,
                "irrationalityScore": 0-100,
                "keyFactors": ["factor1", "factor2", "factor3", "factor4"],
                "detailedAnalysis": "Brief analysis",
                "expectedScore": {"home": 0-5, "away": 0-5},
                "bttsProbability": 0-100,
                "over25Probability": 0-100
            }`;

            const response = await axios.post('https://api.deepseek.com/v1/chat/completions', {
                model: 'deepseek-chat',
                messages: [{ role: 'user', content: prompt }],
                temperature: 0.8,
                max_tokens: 800
            }, {
                headers: { 'Authorization': `Bearer ${CONFIG.DEEPSEEK_API_KEY}` },
                timeout: CONFIG.AI_TIMEOUT
            });

            const content = response.data.choices[0].message.content;
            const cleaned = content.replace(/```json|```/g, '').trim();
            const analysis = utils.safeJsonParse(cleaned, this.getFallbackAnalysis(match, context));

            logger.success(`DeepSeek: ${analysis.prediction} (${analysis.confidence}%)`);
            return { ...analysis, source: 'DeepSeek' };

        } catch (e) {
            logger.warning(`DeepSeek failed: ${e.message}`);
            return null;
        }
    }

    static async analyzeWithOpenAI(match, context) {
        if (!CONFIG.OPENAI_API_KEY) return null;

        try {
            logger.ai(`OpenAI: ${match.home} vs ${match.away}`);

            const response = await axios.post('https://api.openai.com/v1/chat/completions', {
                model: 'gpt-4o',
                messages: [{
                    role: 'user',
                    content: `Analyze ${match.home} vs ${match.away}. Return JSON with prediction, confidence, keyFactors.`
                }],
                temperature: 0.8,
                max_tokens: 600,
                response_format: { type: 'json_object' }
            }, {
                headers: { 'Authorization': `Bearer ${CONFIG.OPENAI_API_KEY}` },
                timeout: CONFIG.AI_TIMEOUT
            });

            const analysis = response.data.choices[0].message.content;
            const parsed = utils.safeJsonParse(analysis, this.getFallbackAnalysis(match, context));

            logger.success(`OpenAI: ${parsed.prediction} (${parsed.confidence}%)`);
            return { ...parsed, source: 'OpenAI' };

        } catch (e) {
            logger.warning(`OpenAI failed: ${e.message}`);
            return null;
        }
    }

    static async analyzeWithGemini(match, context) {
        if (!CONFIG.GEMINI_API_KEY) return null;

        try {
            logger.ai(`Gemini: ${match.home} vs ${match.away}`);

            const response = await axios.post(
                `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash-exp:generateContent?key=${CONFIG.GEMINI_API_KEY}`,
                { contents: [{ parts: [{ text: `Analyze ${match.home} vs ${match.away}. Return JSON with prediction, confidence, keyFactors.` }] }] },
                { timeout: CONFIG.AI_TIMEOUT }
            );

            const text = response.data.candidates[0].content.parts[0].text;
            const cleaned = text.replace(/```json|```/g, '').trim();
            const parsed = utils.safeJsonParse(cleaned, this.getFallbackAnalysis(match, context));

            logger.success(`Gemini: ${parsed.prediction} (${parsed.confidence}%)`);
            return { ...parsed, source: 'Gemini' };

        } catch (e) {
            logger.warning(`Gemini failed: ${e.message}`);
            return null;
        }
    }

    static async analyzeWithGroq(match, context) {
        if (!CONFIG.GROQ_API_KEY) return null;

        try {
            logger.ai(`Groq: ${match.home} vs ${match.away}`);

            const response = await axios.post('https://api.groq.com/openai/v1/chat/completions', {
                model: 'llama-3.3-70b-versatile',
                messages: [{ role: 'user', content: `Analyze ${match.home} vs ${match.away}. Return JSON with prediction, confidence, keyFactors.` }],
                temperature: 0.7,
                max_tokens: 500
            }, {
                headers: { 'Authorization': `Bearer ${CONFIG.GROQ_API_KEY}` },
                timeout: CONFIG.AI_TIMEOUT
            });

            const analysis = response.data.choices[0].message.content;
            const parsed = utils.safeJsonParse(analysis, this.getFallbackAnalysis(match, context));

            logger.success(`Groq: ${parsed.prediction} (${parsed.confidence}%)`);
            return { ...parsed, source: 'Groq' };

        } catch (e) {
            logger.warning(`Groq failed: ${e.message}`);
            return null;
        }
    }

    static getFallbackAnalysis(match, context) {
        const predictions = ['HOME_WIN', 'DRAW', 'AWAY_WIN'];
        const prediction = predictions[Math.floor(Math.random() * predictions.length)];

        return {
            prediction,
            confidence: utils.random(60, 80),
            irrationalityScore: utils.random(45, 75),
            keyFactors: ['Home advantage', 'Recent form', 'Tactical matchup'],
            detailedAnalysis: `Based on available data, this should be a competitive match.`,
            expectedScore: { home: 2, away: 1 },
            bttsProbability: utils.random(45, 70),
            over25Probability: utils.random(50, 75)
        };
    }

    static async ensembleAnalyze(match) {
        try {
            const cached = cache.getAnalysis(match.id);
            if (cached && Date.now() - cached.cachedAt < 86400000) {
                logger.success(`Cache hit: ${match.home} vs ${match.away}`);
                return cached;
            }

            logger.ai(`🎯 Analyzing: ${match.home} vs ${match.away}`);

            // Gather all context data with error handling
            const city = match.city || utils.extractCityFromTeam(match.home);

            const [weather, homeNews, awayNews, homeStats, awayStats, h2h] = await Promise.all([
                ErrorHandler.safeAsync(() => WeatherAPI.getWeather(city), 'WeatherAPI', mockData.generateWeather(city)),
                                                                                               ErrorHandler.safeAsync(() => NewsAPI.getTeamNews(match.home), 'NewsAPI.home', []),
                                                                                               ErrorHandler.safeAsync(() => NewsAPI.getTeamNews(match.away), 'NewsAPI.away', []),
                                                                                               ErrorHandler.safeAsync(() => SportsDataProvider.getTeamStats(match.home), 'Stats.home', mockData.getFallbackTeamStats(match.home)),
                                                                                               ErrorHandler.safeAsync(() => SportsDataProvider.getTeamStats(match.away), 'Stats.away', mockData.getFallbackTeamStats(match.away)),
                                                                                               ErrorHandler.safeAsync(() => SportsDataProvider.getH2H(match.home, match.away), 'H2H', [])
            ]);

            const context = { weather, homeNews, awayNews, homeStats, awayStats, h2h };

            // Try AI models
            const results = await Promise.allSettled([
                this.analyzeWithDeepSeek(match, context),
                                                     this.analyzeWithOpenAI(match, context),
                                                     this.analyzeWithGemini(match, context),
                                                     this.analyzeWithGroq(match, context)
            ]);

            const analyses = results.filter(r => r.status === 'fulfilled' && r.value).map(r => r.value);

            let analysis;

            if (analyses.length === 0) {
                logger.warning(`Using fallback analysis for ${match.home} vs ${match.away}`);
                analysis = this.getFallbackAnalysis(match, context);
                analysis.modelsUsed = ['Fallback AI'];
            } else {
                // Weighted ensemble
                const weights = { 'DeepSeek': 0.40, 'OpenAI': 0.25, 'Gemini': 0.20, 'Groq': 0.15 };
                const votes = { HOME_WIN: 0, DRAW: 0, AWAY_WIN: 0 };
                let totalConfidence = 0, totalIrrationality = 0, totalWeight = 0;
                const allFactors = [];

                analyses.forEach(a => {
                    const weight = weights[a.source] || 0.15;
                    votes[a.prediction] = (votes[a.prediction] || 0) + weight;
                    totalConfidence += (a.confidence || 60) * weight;
                    totalIrrationality += (a.irrationalityScore || 50) * weight;
                    totalWeight += weight;
                    if (a.keyFactors) allFactors.push(...a.keyFactors);
                });

                    const prediction = Object.entries(votes).sort((a, b) => b[1] - a[1])[0][0];

                    const factorFreq = {};
                    allFactors.forEach(f => factorFreq[f] = (factorFreq[f] || 0) + 1);
                    const topFactors = Object.entries(factorFreq)
                    .sort((a, b) => b[1] - a[1])
                    .slice(0, 6)
                    .map(([factor]) => factor);

                    analysis = {
                        matchId: match.id,
                        prediction,
                        confidence: Math.round(totalConfidence / totalWeight),
                        irrationalityScore: Math.round(totalIrrationality / totalWeight),
                        keyFactors: topFactors,
                        modelsUsed: analyses.map(a => a.source),
                        expectedScore: analyses.find(a => a.expectedScore)?.expectedScore || { home: 2, away: 1 },
                        bttsProbability: Math.round(analyses.reduce((s, a) => s + (a.bttsProbability || 50), 0) / analyses.length),
                        over25Probability: Math.round(analyses.reduce((s, a) => s + (a.over25Probability || 50), 0) / analyses.length),
                        detailedAnalysis: analyses.find(a => a.detailedAnalysis)?.detailedAnalysis || '',
                        valueOpportunity: analyses.find(a => a.valueOpportunity)?.valueOpportunity || null,
                        weather: context.weather,
                        homeNews: context.homeNews?.slice(0, 5),
                        awayNews: context.awayNews?.slice(0, 5),
                        homeStats: context.homeStats,
                        awayStats: context.awayStats,
                        h2h: context.h2h?.slice(0, 5),
                        timestamp: new Date().toISOString()
                    };

                    logger.success(`✅ ${match.home} vs ${match.away}: ${prediction} (${analysis.confidence}%) | ${analyses.length} AIs`);
            }

            cache.setAnalysis(match.id, analysis);
            return analysis;

        } catch (e) {
            ErrorHandler.handle(e, `AIAnalyzer.ensembleAnalyze`);
            cache.recordError('ensembleAnalyze', e);

            // Return emergency fallback
            return {
                matchId: match?.id || 'unknown',
                prediction: 'HOME_WIN',
                confidence: 60,
                irrationalityScore: 50,
                keyFactors: ['Error recovery mode'],
                modelsUsed: ['Emergency Fallback'],
                expectedScore: { home: 2, away: 1 },
                timestamp: new Date().toISOString()
            };
        }
    }
}

// ==================== EXPRESS APP ====================
const app = express();

// Global error handling middleware
app.use((err, req, res, next) => {
    const errorResponse = ErrorHandler.handle(err, `${req.method} ${req.path}`);
    cache.recordError(req.path, err);
    res.status(500).json(errorResponse);
});

app.use(helmet({
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
                styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com", "https://cdnjs.cloudflare.com"],
                fontSrc: ["'self'", "https://fonts.gstatic.com", "https://cdnjs.cloudflare.com"],
                scriptSrc: ["'self'", "'unsafe-inline'"],
                imgSrc: ["'self'", "data:", "https:", "http://openweathermap.org"],
                connectSrc: ["'self'"]
        }
    }
}));
app.use(compression());
app.use(cors());
app.use(express.json());
app.use(express.static(__dirname));

app.use('/api/', rateLimit({ windowMs: 15 * 60 * 1000, max: 1000 }));

app.use((req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
        logger.info(`${req.method} ${req.path} ${res.statusCode} ${Date.now() - start}ms`);
    });
    next();
});

// ==================== API ROUTES WITH ERROR HANDLING ====================

app.get('/api/health', (req, res) => {
    try {
        res.json({
            status: 'healthy',
            timestamp: new Date().toISOString(),
                 uptime: process.uptime(),
                 dataSource: 'Rich Mock Data',
                 apis: {
                     deepseek: !!CONFIG.DEEPSEEK_API_KEY,
                     openai: !!CONFIG.OPENAI_API_KEY,
                     gemini: !!CONFIG.GEMINI_API_KEY,
                     groq: !!CONFIG.GROQ_API_KEY
                 },
                 cache: {
                     matches: cache.matches.size,
                     analysis: cache.analysis.size,
                     teamStats: cache.teamStats.size
                 },
                 errors: cache.getErrors().length
        });
    } catch (e) {
        ErrorHandler.handle(e, '/api/health');
        res.status(500).json({ success: false, error: e.message });
    }
});

app.get('/api/matches', async (req, res) => {
    try {
        const { league, limit = 100 } = req.query;
        let matches = cache.getMatches(league, parseInt(limit));

        if (matches.length === 0) {
            matches = await SportsDataProvider.fetchMatches();
            matches = cache.getMatches(league, parseInt(limit));
        }

        res.json({
            success: true,
            matches,
            leagues: cache.getLeagues(),
                 total: matches.length
        });
    } catch (e) {
        const errorResponse = ErrorHandler.handle(e, '/api/matches');
        cache.recordError('/api/matches', e);
        res.status(500).json(errorResponse);
    }
});

app.get('/api/analyze/:matchId', async (req, res) => {
    try {
        const { matchId } = req.params;

        if (!matchId) {
            return res.status(400).json({ success: false, error: 'Match ID required' });
        }

        const matches = cache.getMatches();
        const match = matches.find(m => m.id === matchId);

        if (!match) {
            return res.status(404).json({ success: false, error: 'Match not found' });
        }

        const analysis = await AIAnalyzer.ensembleAnalyze(match);

        res.json({ success: true, match, analysis });
    } catch (e) {
        const errorResponse = ErrorHandler.handle(e, '/api/analyze/:matchId');
        cache.recordError('/api/analyze/:matchId', e);
        res.status(500).json(errorResponse);
    }
});

app.get('/api/analyze', async (req, res) => {
    try {
        const { limit = 20 } = req.query;
        let matches = cache.getMatches(null, parseInt(limit));

        if (matches.length === 0) {
            matches = await SportsDataProvider.fetchMatches();
            matches = cache.getMatches(null, parseInt(limit));
        }

        const analyses = [];
        for (const match of matches) {
            const analysis = await AIAnalyzer.ensembleAnalyze(match);
            if (analysis) analyses.push(analysis);
        }

        res.json({ success: true, analyzed: analyses, count: analyses.length });
    } catch (e) {
        const errorResponse = ErrorHandler.handle(e, '/api/analyze');
        cache.recordError('/api/analyze', e);
        res.status(500).json(errorResponse);
    }
});

app.get('/api/irrationality/top', async (req, res) => {
    try {
        const { limit = 20 } = req.query;
        let matches = cache.getMatches(null, 50);

        if (matches.length === 0) {
            matches = await SportsDataProvider.fetchMatches();
            matches = cache.getMatches(null, 50);
        }

        const analyses = [];
        for (const match of matches) {
            const analysis = await AIAnalyzer.ensembleAnalyze(match);
            if (analysis) analyses.push(analysis);
        }

        const topIrrational = analyses
        .sort((a, b) => (b.irrationalityScore || 0) - (a.irrationalityScore || 0))
        .slice(0, parseInt(limit));

        res.json({ success: true, topIrrational });
    } catch (e) {
        const errorResponse = ErrorHandler.handle(e, '/api/irrationality/top');
        cache.recordError('/api/irrationality/top', e);
        res.status(500).json(errorResponse);
    }
});

app.get('/api/accumulator', async (req, res) => {
    try {
        let matches = cache.getMatches(null, 40);

        if (matches.length === 0) {
            matches = await SportsDataProvider.fetchMatches();
            matches = cache.getMatches(null, 40);
        }

        const analyses = [];
        for (const match of matches) {
            const analysis = await AIAnalyzer.ensembleAnalyze(match);
            if (analysis) analyses.push({ match, analysis });
        }

        const filtered = analyses.filter(({ analysis }) =>
        analysis.confidence > 65 && analysis.prediction === 'HOME_WIN'
        );

        const legs = filtered.slice(0, 6);
        const totalOdds = legs.reduce((acc, { match }) => acc * parseFloat(match.odds?.home || 2.0), 1);

        res.json({
            success: true,
            legs: legs.map(({ match, analysis }) => ({
                id: match.id,
                home: match.home,
                away: match.away,
                league: match.league,
                time: match.time,
                odds: match.odds,
                prediction: analysis.prediction,
                confidence: analysis.confidence,
                irrationality: analysis.irrationalityScore
            })),
            totalOdds: totalOdds.toFixed(2),
                 folds: legs.length,
                 estROI: Math.round((totalOdds - 1) * 100)
        });
    } catch (e) {
        const errorResponse = ErrorHandler.handle(e, '/api/accumulator');
        cache.recordError('/api/accumulator', e);
        res.status(500).json(errorResponse);
    }
});

app.get('/api/leagues', async (req, res) => {
    try {
        let leagues = cache.getLeagues();

        if (leagues.length === 0) {
            await SportsDataProvider.fetchMatches();
            leagues = cache.getLeagues();
        }

        res.json({ success: true, leagues });
    } catch (e) {
        const errorResponse = ErrorHandler.handle(e, '/api/leagues');
        res.status(500).json(errorResponse);
    }
});

app.get('/api/errors', (req, res) => {
    try {
        res.json({ success: true, errors: cache.getErrors() });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

app.post('/api/refresh', async (req, res) => {
    try {
        cache.clear();
        const matches = await SportsDataProvider.fetchMatches();
        res.json({ success: true, matches: matches.length });
    } catch (e) {
        const errorResponse = ErrorHandler.handle(e, '/api/refresh');
        cache.recordError('/api/refresh', e);
        res.status(500).json(errorResponse);
    }
});

app.get('/', (req, res) => {
    try {
        res.sendFile(path.join(__dirname, 'index.html'));
    } catch (e) {
        res.status(500).send('Error loading page');
    }
});

// 404 handler
app.use((req, res) => {
    res.status(404).json({ success: false, error: 'Endpoint not found' });
});

// ==================== START SERVER ====================
(async () => {
    try {
        if (!fs.existsSync('./data')) {
            fs.mkdirSync('./data', { recursive: true });
        }

        // Generate matches immediately
        logger.info('🔄 Generating comprehensive match data...');
        const matches = await SportsDataProvider.fetchMatches();
        logger.success(`Generated ${matches.length} matches with full stats, news, and weather data`);

        const server = app.listen(CONFIG.PORT, () => {
            console.log('\n' + '═'.repeat(70));
            console.log('\x1b[36m   🤖 AI BETTING PRO · WITH COMPREHENSIVE ERROR HANDLING\x1b[0m');
            console.log('═'.repeat(70));
            console.log(`\x1b[32m   ✓ Port:\x1b[0m         ${CONFIG.PORT}`);
            console.log(`\x1b[32m   ✓ Matches:\x1b[0m      ${matches.length} with full data`);
            console.log(`\x1b[32m   ✓ Leagues:\x1b[0m      ${cache.getLeagues().length}`);
            console.log(`\x1b[32m   ✓ Error Handler:\x1b[0m Active`);
            console.log('═'.repeat(70) + '\n');
        });

        // Graceful shutdown
        const shutdown = (signal) => {
            logger.info(`${signal} received, shutting down gracefully...`);
            server.close(() => {
                logger.info('Server closed');
                process.exit(0);
            });

            setTimeout(() => {
                logger.error('Forced shutdown');
                process.exit(1);
            }, 10000);
        };

        process.on('SIGTERM', () => shutdown('SIGTERM'));
        process.on('SIGINT', () => shutdown('SIGINT'));

        // Uncaught errors
        process.on('uncaughtException', (err) => {
            ErrorHandler.handle(err, 'uncaughtException');
            cache.recordError('uncaughtException', err);
        });

        process.on('unhandledRejection', (reason) => {
            ErrorHandler.handle(reason, 'unhandledRejection');
            cache.recordError('unhandledRejection', reason);
        });

    } catch (e) {
        ErrorHandler.handle(e, 'Server Startup');
        console.error('Fatal startup error:', e);
        process.exit(1);
    }
})();

module.exports = app;
